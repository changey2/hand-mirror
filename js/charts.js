/**
 * charts.js
 * 极简实时曲线：六通道 0-1000 随时间的滚动折线，用 Canvas 2D 手写，不依赖图表库。
 */
import { CHANNELS } from './handmath.js';

const HISTORY = 240; // 保留帧数（约 4 秒 @60fps）

export class CurveChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.data = []; // 每项是长度为 6 的 Float32Array
  }

  push(values) {
    this.data.push(Float32Array.from(values));
    if (this.data.length > HISTORY) this.data.shift();
  }

  clear() {
    this.data.length = 0;
  }

  draw() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (!cw || !ch) return;
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) {
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const padT = 6;
    const padB = 6;
    const padL = 26;
    const h = ch - padT - padB;
    const w = cw - padL;

    // 网格与纵轴刻度
    ctx.strokeStyle = '#eef1f6';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#b6c0cd';
    ctx.font = '9px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    [1000, 500, 0].forEach((val, i) => {
      const y = padT + (h / 2) * i;
      ctx.beginPath();
      ctx.moveTo(padL, y + 0.5);
      ctx.lineTo(cw, y + 0.5);
      ctx.stroke();
      ctx.fillText(String(val), padL - 6, y);
    });

    if (this.data.length < 2) {
      ctx.fillStyle = '#c2cad6';
      ctx.textAlign = 'center';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText('等待手部数据…', padL + w / 2, padT + h / 2 - 12);
      return;
    }

    const n = this.data.length;
    const stepX = w / (HISTORY - 1);
    const offset = HISTORY - n;

    CHANNELS.forEach((chDef, ci) => {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < n; i++) {
        const v = this.data[i][ci] / 1000;
        const x = padL + (offset + i) * stepX;
        const y = padT + h * (1 - v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = chDef.color;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.stroke();
    });
  }
}
