/**
 * virtualhand.js
 * 程序化生成的「六通道伺服灵巧手」模型（Three.js）。
 *
 * 造型思路：
 *   - 掌体与指节均为圆角几何（RoundedBoxGeometry），并按长短轴做锥度收窄，接近真实机械手的连杆外观；
 *   - 关节不是外挂的橙色项圈，而是藏在指节接缝处的深色铰链销，只在转动时才露出来；
 *   - 橙色只用在极细的标识环上，整体主色为阳极氧化铝 + 石墨灰；
 *   - 用 RoomEnvironment 生成环境贴图，让金属有真实反射，而不是平涂灰。
 *
 * 驱动接口不变：setChannels([拇指屈曲, 拇指外展, 食指, 中指, 无名指, 小指])，取值 0..1。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/* 每根手指：三段指节长度（米）、根部宽度、各关节弯曲权重 */
const FINGER_SPEC = [
  { name: 'index', x: -0.0298, segs: [0.039, 0.023, 0.017], w: 0.0172, bend: [1.00, 1.00, 0.70], spread: 0.020 },
  { name: 'middle', x: -0.0102, segs: [0.043, 0.025, 0.018], w: 0.0178, bend: [1.00, 1.00, 0.70], spread: 0.006 },
  { name: 'ring', x: 0.0098, segs: [0.039, 0.023, 0.017], w: 0.0166, bend: [1.00, 1.00, 0.70], spread: -0.008 },
  { name: 'pinky', x: 0.0282, segs: [0.031, 0.018, 0.015], w: 0.0142, bend: [1.00, 1.00, 0.68], spread: -0.026 }
];

const MAX_JOINT = {
  mcp: THREE.MathUtils.degToRad(86),
  pip: THREE.MathUtils.degToRad(98),
  dip: THREE.MathUtils.degToRad(52)
};

/* 掌体尺寸与锥度（顶部 1.0 → 腕部 0.86） */
const PALM = { w: 0.082, h: 0.086, d: 0.024, r: 0.007, taperTop: 1.0, taperBottom: 0.86 };

/** 掌体在归一化高度 t（0=底、1=顶）处的横向收窄比例 */
const palmScaleAt = (t) => PALM.taperBottom + (PALM.taperTop - PALM.taperBottom) * t;

/**
 * 沿 Y 轴给几何体做锥度（上下两端按不同比例收窄），让连杆看得出收束。
 */
function taperAlongY(geo, scaleTop = 1, scaleBottom = 1, depthScale = 1) {
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox;
  const span = max.y - min.y || 1;
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - min.y) / span;          // 0 = 底, 1 = 顶
    const s = scaleBottom + (scaleTop - scaleBottom) * t;
    pos.setX(i, pos.getX(i) * s);
    pos.setZ(i, pos.getZ(i) * depthScale);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export class VirtualHand {
  constructor(canvas) {
    this.canvas = canvas;
    this.targets = new Float32Array(6);
    this.current = new Float32Array(6);
    this.spreadTargets = new Float32Array(4);
    this.spreadCurrent = new Float32Array(4);
    this.time = 0;
    this.joints = [];

    this._initScene();
    this._initMaterials();
    this._initLights();
    this._buildHand();

    this._animate = this._animate.bind(this);
    this._raf = requestAnimationFrame(this._animate);
  }

  /* ---------------- 场景 ---------------- */
  _initScene() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef2f8);
    this.scene.fog = new THREE.Fog(0xeef2f8, 0.55, 1.05);

    // 室内环境贴图：金属有真实反射，而不是一片塑料灰
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.01, 3);
    this.camera.position.set(0.172, 0.072, 0.286);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.set(0, 0.030, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 0.17;
    this.controls.maxDistance = 0.75;
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = 2.3;
    this.controls.update();
  }

  _initMaterials() {
    // 阳极氧化铝：浅灰、高金属度、细磨砂
    this.matBody = new THREE.MeshStandardMaterial({
      color: 0xdfe4ec, metalness: 0.88, roughness: 0.28, envMapIntensity: 1.0
    });
    // 关节座与主板：石墨灰
    this.matDark = new THREE.MeshStandardMaterial({
      color: 0x3b4450, metalness: 0.82, roughness: 0.42, envMapIntensity: 0.9
    });
    // 铰链销：更深的哑光金属，藏在接缝里
    this.matPin = new THREE.MeshStandardMaterial({
      color: 0x232a33, metalness: 0.7, roughness: 0.55
    });
    // 标识环：品牌橙，用量极少
    this.matAccent = new THREE.MeshStandardMaterial({
      color: 0xff6a00, metalness: 0.35, roughness: 0.4, emissive: 0x2a0d00, envMapIntensity: 0.8
    });
    // 指腹软胶
    this.matPad = new THREE.MeshStandardMaterial({
      color: 0x59636f, metalness: 0.1, roughness: 0.85
    });
  }

  _initLights() {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd6dfeb, 0.55));

    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(0.26, 0.40, 0.46);
    key.castShadow = true;
    key.shadow.mapSize.set(1536, 1536);
    key.shadow.camera.near = 0.1;
    key.shadow.camera.far = 1.4;
    key.shadow.camera.left = -0.2;
    key.shadow.camera.right = 0.2;
    key.shadow.camera.top = 0.2;
    key.shadow.camera.bottom = -0.2;
    key.shadow.radius = 4;
    key.shadow.bias = -0.001;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xd8e6ff, 0.75);
    fill.position.set(-0.42, 0.05, 0.30);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffd7b3, 0.6);
    rim.position.set(0.05, -0.25, -0.45);
    this.scene.add(rim);
  }

  /* ---------------- 建模 ---------------- */
  _buildHand() {
    this.hand = new THREE.Group();
    // 旋转 180°：掌心朝相机，与镜像画面里「摊开手掌」的观感一致
    this.hand.rotation.y = Math.PI;
    this.scene.add(this.hand);

    this._buildPalm();
    this._buildWrist();

    FINGER_SPEC.forEach((spec, i) => {
      const finger = this._buildFinger(spec);
      finger.root.position.set(spec.x, PALM.h / 2 - 0.004, 0);
      finger.root.rotation.z = spec.spread;   // 轻微扇形，避免四指像梳齿一样平行
      this.hand.add(finger.root);
      this.joints.push({ channel: 2 + i, pivots: finger.pivots, bend: spec.bend, root: finger.root, baseSpread: spec.spread });
    });

    this.thumb = this._buildThumb();

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1.4, 1.4),
      new THREE.ShadowMaterial({ opacity: 0.13 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.132;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  _buildPalm() {
    // 掌体：圆角 + 向腕部收窄
    const geo = taperAlongY(
      new RoundedBoxGeometry(PALM.w, PALM.h, PALM.d, 5, PALM.r),
      PALM.taperTop, PALM.taperBottom, 1.0
    );
    const palm = new THREE.Mesh(geo, this.matBody);
    palm.castShadow = true;
    palm.receiveShadow = true;
    this.hand.add(palm);

    // 手背主板：贴在手背一侧（本地方向 +Z）
    const plateGeo = taperAlongY(
      new RoundedBoxGeometry(PALM.w * 0.74, PALM.h * 0.66, 0.005, 4, 0.0022),
      1.0, 0.9, 1
    );
    const plate = new THREE.Mesh(plateGeo, this.matDark);
    plate.position.set(0, 0.004, PALM.d / 2 - 0.0015);
    plate.castShadow = true;
    this.hand.add(plate);

    // 掌心软胶垫（朝相机一侧），有功能含义：抓握时的摩擦面
    const padW = PALM.w * 0.58;
    const padH = PALM.h * 0.40;
    const padGeo = taperAlongY(
      new RoundedBoxGeometry(padW, padH, 0.0032, 4, 0.0014),
      0.95, 1.0, 1
    );
    const palmPad = new THREE.Mesh(padGeo, this.matDark);
    palmPad.position.set(0, 0.006, -PALM.d / 2 - 0.0004);
    this.hand.add(palmPad);


    // 掌心细折痕
    const crease = new THREE.Mesh(
      new RoundedBoxGeometry(PALM.w * 0.40, 0.0018, 0.0022, 3, 0.0008),
      this.matPin
    );
    crease.position.set(0.001, -0.014, -PALM.d / 2 - 0.0006);
    this.hand.add(crease);

    // 掌侧标识环：一条贴合锥度的橙色细带（不是穿透掌体的圆环）
    const bandY = -PALM.h / 2 + 0.011;
    const bandH = 0.0038;
    const t0 = (bandY - bandH / 2 + PALM.h / 2) / PALM.h;
    const t1 = (bandY + bandH / 2 + PALM.h / 2) / PALM.h;
    const bandGeo = taperAlongY(
      new RoundedBoxGeometry(PALM.w * 1.018, bandH, PALM.d * 1.04, 3, 0.0012),
      palmScaleAt(t1), palmScaleAt(t0), 1
    );
    const band = new THREE.Mesh(bandGeo, this.matAccent);
    band.position.set(0, bandY, 0);
    this.hand.add(band);
  }

  _buildWrist() {
    // 腕部：上宽下略窄，与掌体底部的锥度衔接
    const wristY = -PALM.h / 2 - 0.010;
    const wristH = 0.026;
    const geo = taperAlongY(
      new RoundedBoxGeometry(0.064, wristH, 0.024, 5, 0.007),
      1.0, 0.9, 1
    );
    const wrist = new THREE.Mesh(geo, this.matBody);
    wrist.position.set(0, wristY, 0);
    wrist.castShadow = true;
    wrist.receiveShadow = true;
    this.hand.add(wrist);

    // 掌腕之间的深色密封环，把接缝收干净
    const gasket = new THREE.Mesh(
      new RoundedBoxGeometry(0.0682, 0.0030, 0.0262, 3, 0.0010),
      this.matPin
    );
    gasket.position.set(0, -PALM.h / 2 - 0.001, 0);
    this.hand.add(gasket);

  }

  _buildFinger(spec) {
    const root = new THREE.Group();
    const pivots = [];
    let parent = root;

    spec.segs.forEach((segLen, i) => {
      const pivot = new THREE.Group();
      parent.add(pivot);

      const w = spec.w * (1 - i * 0.09);
      const d = w * 0.94;
      const radius = Math.min(w, d) * 0.34;

      const geo = taperAlongY(new RoundedBoxGeometry(w, segLen, d, 4, radius), 0.9, 1.0, 1);
      const mesh = new THREE.Mesh(geo, this.matBody);
      mesh.position.y = segLen / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      pivot.add(mesh);

      if (i === 0) {
        // 指根：略宽的深色关节座，压住手掌与指节的接缝
        const cap = new THREE.Mesh(
          new RoundedBoxGeometry(w * 1.06, w * 0.72, d * 1.02, 3, w * 0.3),
          this.matDark
        );
        cap.position.y = 0.002;
        cap.castShadow = true;
        pivot.add(cap);
      } else {
        // 铰链销：横穿指节的细圆柱，只在关节张开时露出
        const pin = new THREE.Mesh(
          new THREE.CylinderGeometry(w * 0.27, w * 0.27, d * 0.95, 12),
          this.matPin
        );
        pin.rotation.z = Math.PI / 2;
        pivot.add(pin);
      }

      pivots.push(pivot);

      const next = new THREE.Group();
      next.position.y = segLen;
      pivot.add(next);
      parent = next;
    });

    // 指尖：圆角块 + 指腹软胶垫（软胶朝掌心一侧，即本地 -Z）
    const tw = spec.w * 0.82;
    const tip = new THREE.Mesh(
      new RoundedBoxGeometry(tw, spec.segs[2] * 0.42, tw * 0.9, 4, tw * 0.3),
      this.matBody
    );
    tip.castShadow = true;
    parent.add(tip);

    const pad = new THREE.Mesh(
      new RoundedBoxGeometry(tw * 0.8, spec.segs[2] * 0.34, tw * 0.24, 3, tw * 0.12),
      this.matPad
    );
    pad.position.set(0, 0, -tw * 0.4);
    parent.add(pad);

    return { root, pivots };
  }

  _buildThumb() {
    const root = new THREE.Group();
    root.position.set(-PALM.w / 2 + 0.016, -0.018, 0.006);
    root.rotation.z = 0.78;
    root.rotation.x = 0.14;
    this.hand.add(root);

    // 大鱼际：填上拇指根与掌体之间的缺口
    const thenar = new THREE.Mesh(
      new RoundedBoxGeometry(0.026, 0.042, 0.024, 4, 0.009),
      this.matBody
    );
    thenar.position.set(0.006, -0.002, 0);
    thenar.rotation.z = -0.22;
    thenar.castShadow = true;
    root.add(thenar);

    const abdGroup = new THREE.Group();   // 外展通道作用在这一层
    root.add(abdGroup);

    const segs = [0.031, 0.024, 0.019];
    const baseW = 0.0190;
    const pivots = [];
    let parent = abdGroup;

    segs.forEach((segLen, i) => {
      const pivot = new THREE.Group();
      parent.add(pivot);

      const w = baseW * (1 - i * 0.09);
      const d = w * 0.95;
      const geo = taperAlongY(new RoundedBoxGeometry(w, segLen, d, 4, Math.min(w, d) * 0.34), 0.9, 1.0, 1);
      const mesh = new THREE.Mesh(geo, this.matBody);
      mesh.position.y = segLen / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      pivot.add(mesh);

      if (i === 0) {
        const cap = new THREE.Mesh(
          new RoundedBoxGeometry(w * 1.05, w * 0.7, d * 1.02, 3, w * 0.3),
          this.matDark
        );
        cap.position.y = 0.002;
        cap.castShadow = true;
        pivot.add(cap);
      } else {
        const pin = new THREE.Mesh(
          new THREE.CylinderGeometry(w * 0.27, w * 0.27, d * 0.95, 12),
          this.matPin
        );
        pin.rotation.z = Math.PI / 2;
        pivot.add(pin);
      }

      pivots.push(pivot);

      const next = new THREE.Group();
      next.position.y = segLen;
      pivot.add(next);
      parent = next;
    });

    const tw = baseW * 0.82;
    const tip = new THREE.Mesh(
      new RoundedBoxGeometry(tw, segs[2] * 0.42, tw * 0.9, 4, tw * 0.3),
      this.matBody
    );
    tip.castShadow = true;
    parent.add(tip);

    const pad = new THREE.Mesh(
      new RoundedBoxGeometry(tw * 0.82, segs[2] * 0.34, tw * 0.24, 3, tw * 0.12),
      this.matPad
    );
    pad.position.set(0, 0, -tw * 0.4);
    parent.add(pad);

    return { root, abdGroup, pivots };
  }

  /* ---------------- 驱动 ---------------- */
  setChannels(unit) {
    this.targets.set(unit);
  }

  /**
   * 四指外展角（弧度，已按增益缩放；正 = 偏向食指侧）。
   * 顺序与 FINGER_SPEC 一致：食指、中指、无名指、小指。
   */
  setSpread(radians) {
    this.spreadTargets.set(radians);
  }

  _apply() {
    const c = this.current;
    // 模型侧死区：通道 6% 以下一律视为完全伸直，避免真手伸直时模型仍残留几度弯曲
    const ease = (v) => Math.max(0, (v - 0.06) / 0.94);
    for (let i = 0; i < this.joints.length; i++) {
      const j = this.joints[i];
      const v = ease(c[j.channel]);
      j.pivots[0].rotation.x = -MAX_JOINT.mcp * v * j.bend[0];
      j.pivots[1].rotation.x = -MAX_JOINT.pip * v * j.bend[1];
      j.pivots[2].rotation.x = -MAX_JOINT.dip * v * j.bend[2];
      // 外展：整根手指绕掌面法向左右摆开（基础角 + 实测张角）
      j.root.rotation.z = THREE.MathUtils.clamp(
        j.baseSpread + this.spreadCurrent[i], -0.62, 0.62
      );
    }

    const flex = ease(c[0]);
    const abd = c[1];
    this.thumb.root.rotation.z = 0.78 + THREE.MathUtils.degToRad(20) * (abd - 0.5) * 2;
    this.thumb.root.rotation.y = THREE.MathUtils.degToRad(-12) * abd;
    this.thumb.pivots[0].rotation.x = -THREE.MathUtils.degToRad(42) * flex;
    this.thumb.pivots[1].rotation.x = -THREE.MathUtils.degToRad(58) * flex;
    this.thumb.pivots[2].rotation.x = -THREE.MathUtils.degToRad(40) * flex;
  }

  _animate(t) {
    this._raf = requestAnimationFrame(this._animate);
    const dt = Math.min(0.12, (t - (this.time || t)) / 1000);   // 低帧率下也要能跟上
    this.time = t;

    const k = 1 - Math.pow(0.0015, dt);
    for (let i = 0; i < 6; i++) this.current[i] += (this.targets[i] - this.current[i]) * k;
    for (let i = 0; i < 4; i++) {
      this.spreadCurrent[i] += (this.spreadTargets[i] - this.spreadCurrent[i]) * k;
    }

    this._apply();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
