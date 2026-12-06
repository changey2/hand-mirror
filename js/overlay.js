/**
 * overlay.js
 * 在摄像头画面上叠加 21 关键点骨架。
 * 需要处理 object-fit: cover 的裁剪偏移，以及镜像显示时的 x 翻转。
 */

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],           // 拇指
  [0, 5], [5, 6], [6, 7], [7, 8],           // 食指
  [5, 9], [9, 10], [10, 11], [11, 12],      // 中指
  [9, 13], [13, 14], [14, 15], [15, 16],    // 无名指
  [13, 17], [17, 18], [18, 19], [19, 20],   // 小指
  [0, 17]                                    // 掌根
];

const TIP_IDX = new Set([4, 8, 12, 16, 20]);

export class SkeletonOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  _fit(cw, ch, vw, vh) {
    const scale = Math.max(cw / vw, ch / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    return { dw, dh, ox: (cw - dw) / 2, oy: (ch - dh) / 2, cw };
  }

  clear() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * @param {Array} landmarks 归一化关键点
   * @param {HTMLVideoElement} video
   * @param {boolean} mirror
   */
  draw(landmarks, video, mirror = true) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) {
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    if (!landmarks || !landmarks.length) return;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const { dw, dh, ox, oy } = this._fit(cw, ch, vw, vh);

    const pts = landmarks.map((p) => {
      let x = ox + p.x * dw;
      const y = oy + p.y * dh;
      if (mirror) x = cw - x;
      return { x, y };
    });

    // 连线
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 4;
    for (const [a, b] of CONNECTIONS) {
      ctx.beginPath();
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
      ctx.stroke();
    }

    // 关键点
    ctx.shadowBlur = 0;
    pts.forEach((p, i) => {
      const isTip = TIP_IDX.has(i);
      ctx.beginPath();
      ctx.arc(p.x, p.y, isTip ? 5.2 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = isTip ? '#ff6a00' : '#ffffff';
      ctx.fill();
      if (isTip) {
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(255,255,255,.9)';
        ctx.stroke();
      }
    });
  }
}
