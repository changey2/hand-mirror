/**
 * gesture.js
 * 静态手势识别（基于六通道阈值）与训练评分。
 * 索引：0 拇指屈曲 1 拇指外展 2 食指 3 中指 4 无名指 5 小指（0..1）
 */

const T = {
  open: 0.25,
  closed: 0.62
};

/**
 * @param {number[]} ch 六通道 0..1
 * @returns {{name:string, key:string}}
 */
export function classify(ch) {
  const [th, abd, idx, mid, ring, pky] = ch;
  const four = [idx, mid, ring, pky];
  const curledN = four.filter((v) => v > T.closed).length;
  const extendedN = four.filter((v) => v < T.open).length;

  if (curledN >= 3 && th > 0.55) return { name: '握拳', key: 'fist' };
  if (extendedN >= 3 && th < 0.45) return { name: '张开', key: 'open' };

  // 捏合：拇指与食指都弯向掌心，其余手指收拢
  if (th > 0.45 && th < 0.85 && idx > 0.35 && idx < 0.9 && mid > 0.7 && ring > 0.7) {
    return { name: '捏合', key: 'pinch' };
  }
  if (idx < 0.3 && mid < 0.3 && ring > 0.55 && pky > 0.55) {
    return { name: '比耶', key: 'victory' };
  }
  if (idx < 0.3 && mid > 0.55 && ring > 0.55 && pky > 0.55) {
    return { name: '指向', key: 'point' };
  }
  if (th < 0.35 && abd > 0.6 && curledN >= 3) {
    return { name: '点赞', key: 'thumbup' };
  }
  return { name: '过渡中', key: 'unknown' };
}

/** 训练模式的目标手势（六通道目标值 0..1） */
export const TRAIN_TARGETS = [
  { key: 'open', name: '张开手掌', v: [0.06, 0.85, 0.05, 0.05, 0.05, 0.05] },
  { key: 'fist', name: '握拳', v: [0.92, 0.15, 0.95, 0.95, 0.95, 0.95] },
  { key: 'pinch', name: '拇指-食指捏合', v: [0.65, 0.4, 0.62, 0.85, 0.85, 0.85] },
  { key: 'victory', name: '比耶（V）', v: [0.4, 0.5, 0.05, 0.05, 0.9, 0.9] },
  { key: 'point', name: '指向（食指）', v: [0.8, 0.25, 0.05, 0.9, 0.9, 0.9] },
  { key: 'thumbup', name: '点赞（竖拇指）', v: [0.1, 0.9, 0.92, 0.92, 0.92, 0.92] }
];

/**
 * 与目标手势的匹配度（0-100），按六通道平均绝对误差换算。
 * @param {number[]} ch 当前六通道 0..1
 * @param {number[]} target 目标六通道
 */
export function scoreAgainst(ch, target) {
  let sum = 0;
  for (let i = 0; i < 6; i++) sum += Math.abs((ch[i] || 0) - target[i]);
  return Math.max(0, Math.round((1 - sum / 6) * 100));
}
