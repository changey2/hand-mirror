/**
 * main.js
 * 应用主流程：摄像头 → MediaPipe 手部关键点 → 六通道映射与滤波 → 虚拟灵巧手 + 数据面板
 */
import { FilesetResolver, HandLandmarker } from '../libs/vision_bundle.mjs';
import { CHANNELS, DEFAULT_PARAMS, ChannelFilter, computeRawChannels, computeFingerSpread, channelsToUnit } from './handmath.js';
import { VirtualHand } from './virtualhand.js';
import { SkeletonOverlay } from './overlay.js';
import { CurveChart } from './charts.js';
import { classify, TRAIN_TARGETS, scoreAgainst } from './gesture.js';

// 依赖全部本地化（libs/），部署到 GitHub Pages 后无需访问任何外部 CDN
// 用 import.meta.url 解析成绝对地址，避免相对页面路径出错
const MODEL_URL = new URL('../libs/hand_landmarker.task', import.meta.url).href;
const WASM_ROOT = new URL('../libs/wasm', import.meta.url).href;

const $ = (id) => document.getElementById(id);

const el = {
  video: $('video'),
  overlay: $('overlay'),
  camStage: $('camStage'),
  camHint: $('camHint'),
  three: $('three'),
  statusModel: $('statusModel'),
  statusHand: $('statusHand'),
  statusFps: $('statusFps'),
  btnStart: $('btnStart'),
  chkMirror: $('chkMirror'),
  gestureBig: $('gestureBig'),
  bars: $('bars'),
  legend: $('legend'),
  curve: $('curve'),
  params: $('params'),
  btnResetParams: $('btnResetParams'),
  targetSelect: $('targetSelect'),
  score: $('score'),
  scoreFill: $('scoreFill'),
  recCount: $('recCount'),
  btnRec: $('btnRec'),
  btnPlay: $('btnPlay'),
  btnJson: $('btnJson'),
  btnCsv: $('btnCsv'),
  playFill: $('playFill')
};

const state = {
  params: { ...DEFAULT_PARAMS },
  running: false,
  landmarks: null,
  channels1000: new Float32Array(6),
  lastTs: -1,
  fps: 0,
  frames: 0,
  fpsT: 0
};

/* ---------------- UI 构建 ---------------- */
const barEls = [];
function buildBars() {
  CHANNELS.forEach((ch, i) => {
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.innerHTML = `<span class="bar-name">${ch.name}</span>
      <span class="bar-track"><span class="bar-fill" style="background:${ch.color}"></span></span>
      <span class="bar-val">0</span>`;
    el.bars.appendChild(row);
    barEls.push({
      fill: row.querySelector('.bar-fill'),
      val: row.querySelector('.bar-val'),
      index: i
    });

    const lg = document.createElement('span');
    lg.innerHTML = `<i style="background:${ch.color}"></i>${ch.name}`;
    el.legend.appendChild(lg);
  });
}

const paramDefs = [
  { key: 'medianWindow', label: '中值滤波帧数', min: 1, max: 11, step: 2, fmt: (v) => `${v}` },
  { key: 'deadzone', label: '防抖死区', min: 0, max: 60, step: 1, fmt: (v) => `${v}` },
  { key: 'maxStep', label: '单帧最大步长', min: 20, max: 400, step: 10, fmt: (v) => `${v}` },
  { key: 'response', label: '视觉响应', min: 0.1, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'spreadGain', label: '手指张开增益', min: 0.2, max: 2.5, step: 0.1, fmt: (v) => `${v.toFixed(1)}×` }
];

const paramInputs = {};
function buildParams() {
  paramDefs.forEach((def) => {
    const row = document.createElement('div');
    row.className = 'param';
    row.innerHTML = `<label>${def.label}</label>
      <input type="range" min="${def.min}" max="${def.max}" step="${def.step}" value="${state.params[def.key]}">
      <span class="val">${def.fmt(state.params[def.key])}</span>`;
    const input = row.querySelector('input');
    const val = row.querySelector('.val');
    input.addEventListener('input', () => {
      state.params[def.key] = parseFloat(input.value);
      val.textContent = def.fmt(state.params[def.key]);
    });
    el.params.appendChild(row);
    paramInputs[def.key] = { input, val, def };
  });

  [['invertThumbFlex', '拇指屈曲反向'], ['invertThumbAbd', '拇指外展反向']].forEach(([key, label]) => {
    const row = document.createElement('div');
    row.className = 'param-check';
    row.innerHTML = `<input type="checkbox" id="${key}"><label for="${key}">${label}</label>`;
    el.params.appendChild(row);
    row.querySelector('input').addEventListener('change', (e) => {
      state.params[key] = e.target.checked;
    });
  });
}

function resetParams() {
  // 注意：就地覆盖，保持 filter.params 的引用不失效
  Object.assign(state.params, DEFAULT_PARAMS);
  paramDefs.forEach((def) => {
    const p = paramInputs[def.key];
    p.input.value = state.params[def.key];
    p.val.textContent = def.fmt(state.params[def.key]);
  });
  $('invertThumbFlex').checked = false;
  $('invertThumbAbd').checked = false;
  filter.reset();
}

function buildTargets() {
  TRAIN_TARGETS.forEach((t) => {
    const o = document.createElement('option');
    o.value = t.key;
    o.textContent = t.name;
    el.targetSelect.appendChild(o);
  });
}

/* ---------------- 组件实例 ---------------- */
buildBars();
buildParams();
buildTargets();

const filter = new ChannelFilter(state.params);
const chart = new CurveChart(el.curve);
const overlay = new SkeletonOverlay(el.overlay);
const hand = new VirtualHand(el.three);

function resizeAll() {
  hand.resize();
  overlay.draw(null, el.video, el.chkMirror.checked);
  chart.draw();
}
window.addEventListener('resize', resizeAll);
setTimeout(resizeAll, 60);

/* ---------------- 模型与摄像头 ---------------- */
let landmarker = null;

function setPill(node, text, cls) {
  node.textContent = text;
  node.className = `pill ${cls}`;
}

/** 带下载进度的模型获取，返回 ArrayBuffer 供 modelAssetBuffer 使用 */
async function fetchModelWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`模型下载失败 HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total) onProgress(Math.min(99, Math.round((received / total) * 100)));
  }
  const out = new Uint8Array(received);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

async function initModel() {
  try {
    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
    const modelBuf = await fetchModelWithProgress(MODEL_URL, (pct) => {
      setPill(el.statusModel, `模型下载 ${pct}%`, 'pill-warn');
    });
    setPill(el.statusModel, '模型初始化…', 'pill-warn');
    const buildOpts = (delegate, useBuffer) => ({
      baseOptions: useBuffer
        ? { modelAssetBuffer: modelBuf, delegate }
        : { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.55,
      minTrackingConfidence: 0.5
    });
    // 依次尝试：GPU+内存模型 → CPU+内存模型 → CPU+按路径加载（兼容性兜底）
    const plans = [['GPU', true], ['CPU', true], ['CPU', false]];
    let created = false;
    for (const [delegate, useBuffer] of plans) {
      try {
        landmarker = await HandLandmarker.createFromOptions(vision, buildOpts(delegate, useBuffer));
        created = true;
        break;
      } catch (e) {
        console.warn(`模型创建失败（delegate=${delegate}, buffer=${useBuffer}）`, e);
      }
    }
    if (!created) throw new Error('模型创建失败，三种方案均不可用');
    setPill(el.statusModel, '模型就绪', 'pill-ok');
    el.btnStart.disabled = false;
    el.btnStart.textContent = '开启摄像头';
  } catch (e) {
    console.error(e);
    setPill(el.statusModel, '模型加载失败', 'pill-err');
    el.camHint.textContent = '模型加载失败：首次打开需下载约 18 MB 依赖，请检查网络后刷新重试；也可在本地用 启动预览.bat 运行。';
  }
}

async function startCamera() {
  if (!landmarker) {
    el.camHint.style.display = '';
    el.camHint.textContent = '模型还在下载/初始化中（首次约 18 MB），稍等片刻再点；网络慢时可能需要 1 分钟以上。';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false
    });
    el.video.srcObject = stream;
    await el.video.play();
    el.video.classList.add('on');
    el.camHint.style.display = 'none';
    state.running = true;
    el.btnStart.textContent = '运行中';
    el.btnStart.disabled = true;
    setPill(el.statusHand, '等待手部进入画面', 'pill-warn');
    requestAnimationFrame(loop);
  } catch (e) {
    console.error(e);
    el.camHint.textContent = '摄像头启动失败：请确认已授权，且页面通过 https 或 localhost 打开。';
    setPill(el.statusHand, '摄像头不可用', 'pill-err');
  }
}

/* ---------------- 主循环 ---------------- */
let lastVideoTime = -1;

function loop(now) {
  if (!state.running) return;
  requestAnimationFrame(loop);

  // FPS
  state.frames++;
  if (now - state.fpsT > 500) {
    state.fps = Math.round((state.frames * 1000) / (now - state.fpsT));
    state.frames = 0;
    state.fpsT = now;
    setPill(el.statusFps, `${state.fps} FPS`, 'pill-idle');
  }

  const video = el.video;
  if (video.readyState < 2) return;

  const ts = now;
  if (video.currentTime !== lastVideoTime && ts > state.lastTs) {
    lastVideoTime = video.currentTime;
    state.lastTs = ts;
    try {
      const res = landmarker.detectForVideo(video, ts);
      const lms = res.landmarks && res.landmarks[0];
      const world = res.worldLandmarks && res.worldLandmarks[0];
      state.landmarks = lms || null;
      if (lms) onHand(lms, world);
      else onNoHand();
    } catch (e) {
      console.warn('推理异常', e);
    }
  }

  overlay.draw(state.landmarks, video, el.chkMirror.checked);
  chart.draw();
}

function onNoHand() {
  filter.reset();
  // 手离开画面时回到「开掌」安全姿态，与桌面版退出时发送开掌指令的行为一致
  hand.setChannels([0.03, 0.5, 0.02, 0.02, 0.02, 0.02]);
  hand.setSpread([0, 0, 0, 0]);
  for (const b of barEls) {
    b.fill.style.width = '0%';
    b.val.textContent = '0';
  }
  setPill(el.statusHand, '未检测到手', 'pill-idle');
  el.gestureBig.textContent = '--';
  el.score.textContent = '--';
  el.scoreFill.style.width = '0%';
}

function onHand(lms, world) {
  const src = world && world.length === 21 ? world : lms;
  const raw = computeRawChannels(src);
  const arr = [raw.thumbFlex, raw.thumbAbd, raw.index, raw.middle, raw.ring, raw.pinky];
  const out = filter.push(arr);          // Float32Array 0-1000
  state.channels1000 = out;

  const unit = channelsToUnit(out, state.params);
  hand.setChannels(unit);

  // 四指外展：landmark 实测张角 × 增益，限制在 ±0.55rad（约 31°）
  const gain = state.params.spreadGain;
  const spread = computeFingerSpread(src).map((v) => Math.max(-0.55, Math.min(0.55, v * gain)));
  hand.setSpread(spread);

  setPill(el.statusHand, '已跟踪手部', 'pill-ok');

  // 通道条
  for (const b of barEls) {
    const v = out[b.index];
    b.fill.style.width = `${Math.max(0, Math.min(100, v / 10))}%`;
    b.val.textContent = Math.round(v);
  }

  // 曲线
  chart.push(out);

  // 手势
  const g = classify(unit);
  el.gestureBig.textContent = g.name;

  // 训练评分
  const target = TRAIN_TARGETS.find((t) => t.key === el.targetSelect.value) || TRAIN_TARGETS[0];
  const s = scoreAgainst(unit, target.v);
  el.score.textContent = `${s}`;
  el.scoreFill.style.width = `${s}%`;
  el.score.style.color = s > 85 ? '#12a67a' : s > 60 ? '#ff6a00' : '#8d99a8';

  // 录制
  if (rec.active) pushRecord(now, out, g.key);
}

/* ---------------- 录制 / 回放 / 导出 ---------------- */
const rec = { active: false, data: [], t0: 0, playing: false, playT: 0, cursor: 0 };
const MAX_FRAMES = 3000;

el.btnRec.addEventListener('click', () => {
  if (!rec.active) {
    rec.data = [];
    rec.t0 = performance.now();
    rec.active = true;
    el.btnRec.textContent = '停止录制';
    el.btnRec.classList.add('btn-rec-on');
    el.recCount.textContent = '0 帧';
  } else {
    rec.active = false;
    el.btnRec.textContent = '开始录制';
    el.btnRec.classList.remove('btn-rec-on');
  }
});

function pushRecord(now, out, gesture) {
  if (rec.data.length >= MAX_FRAMES) {
    rec.active = false;
    el.btnRec.textContent = '开始录制';
    el.btnRec.classList.remove('btn-rec-on');
    return;
  }
  rec.data.push({
    t: Math.round(now - rec.t0),
    ch: [out[0], out[1], out[2], out[3], out[4], out[5]].map((v) => Math.round(v)),
    g: gesture
  });
  el.recCount.textContent = `${rec.data.length} 帧`;
}

el.btnPlay.addEventListener('click', () => {
  if (!rec.data.length) return;
  if (rec.playing) {
    rec.playing = false;
    el.btnPlay.textContent = '回放';
    return;
  }
  rec.playing = true;
  rec.playT = 0;
  rec.cursor = 0;
  rec.lastT = 0;
  el.btnPlay.textContent = '停止';
  playStep(performance.now());
});

function playStep(now) {
  if (!rec.playing) return;
  if (!rec.lastT) rec.lastT = now;
  rec.playT += now - rec.lastT;
  rec.lastT = now;

  while (rec.cursor < rec.data.length - 1 && rec.data[rec.cursor].t < rec.playT) rec.cursor++;
  const frame = rec.data[rec.cursor];
  if (!frame) return;

  const unit = channelsToUnit(frame.ch, state.params);
  hand.setChannels(unit);
  for (const b of barEls) {
    b.fill.style.width = `${frame.ch[b.index] / 10}%`;
    b.val.textContent = frame.ch[b.index];
  }
  chart.push(frame.ch);
  chart.draw();
  el.gestureBig.textContent = `回放 · ${frame.g || ''}`;
  el.playFill.style.width = `${(rec.cursor / rec.data.length) * 100}%`;

  if (rec.cursor >= rec.data.length - 1) {
    rec.playing = false;
    rec.lastT = 0;
    el.btnPlay.textContent = '回放';
    return;
  }
  requestAnimationFrame(playStep);
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

el.btnJson.addEventListener('click', () => {
  if (!rec.data.length) return;
  const payload = {
    app: 'HandMirror',
    version: 1,
    created: new Date().toISOString(),
    params: state.params,
    channels: CHANNELS.map((c) => c.key),
    frames: rec.data
  };
  download(`handmirror-${stamp()}.json`, JSON.stringify(payload, null, 1), 'application/json');
});

el.btnCsv.addEventListener('click', () => {
  if (!rec.data.length) return;
  const header = ['time_ms', 'thumb_flex', 'thumb_abd', 'index', 'middle', 'ring', 'pinky', 'gesture'];
  const lines = [header.join(',')];
  for (const f of rec.data) lines.push([f.t, ...f.ch, f.g].join(','));
  download(`handmirror-${stamp()}.csv`, lines.join('\n'), 'text/csv;charset=utf-8');
});

/* ---------------- 事件绑定 ---------------- */
el.btnStart.addEventListener('click', startCamera);
el.chkMirror.addEventListener('change', () => {
  el.video.classList.toggle('no-mirror', !el.chkMirror.checked);
});
el.btnResetParams.addEventListener('click', resetParams);
el.targetSelect.addEventListener('change', () => {
  el.score.textContent = '--';
  el.scoreFill.style.width = '0%';
});

/* ---------------- 启动 ---------------- */
// 暴露调试接口：便于在控制台注入通道值检查模型，或用于录制回放二次开发
window.HandMirror = { hand, chart, filter, state, rec };

initModel();
