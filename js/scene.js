// scene.js — 渲染器 / 天空 / 光照 / 相机 / 季节调色
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const SKY_TOP = new THREE.Color(0x2c6cb4);
export const SKY_MID = new THREE.Color(0x8fc2e6);
export const SKY_HOR = new THREE.Color(0xdcecf6);

/* ------------------------------------------------------------------ 季节配方 */
// 颜色都是 sRGB 十六进制；three 会自动转线性
export const SEASONS = {
  春: {
    grass: 0x4e7a2e, turf: 0x6d9b3f, conifer: 0x1d4a24, broadleaf: 0x3f7a30, bush: 0x2b5c2b,
    mtnNear: 0x33482f, mtnFar: 0x4a6a66, rock: 0x8a8a82,
    skyTop: 0x3a7cc0, skyMid: 0x93c5e8, skyHor: 0xe2eef7,
    fog: 0xdcecf6, fogNear: 130, fogFar: 430,
    sunElev: 52, sunColor: 0xfff5e2, sunPower: 3.4, exposure: 0.96, hemi: 0.60,
  },
  夏: {
    grass: 0x3c6b24, turf: 0x5f8f33, conifer: 0x17401e, broadleaf: 0x2f6b28, bush: 0x24512a,
    mtnNear: 0x2d452a, mtnFar: 0x3f5f63, rock: 0x9a9a90,
    skyTop: 0x2563ae, skyMid: 0x83bce4, skyHor: 0xd9eaf5,
    fog: 0xd6e8f4, fogNear: 150, fogFar: 470,
    sunElev: 68, sunColor: 0xfffaf0, sunPower: 3.6, exposure: 1.00, hemi: 0.62,
  },
  秋: {
    grass: 0x7a7a35, turf: 0x8f8f3f, conifer: 0x234a22, broadleaf: 0xb06a22, bush: 0x7a5a24,
    mtnNear: 0x3f4030, mtnFar: 0x556663, rock: 0x93887a,
    skyTop: 0x3f6fa8, skyMid: 0x9dbcda, skyHor: 0xefe2cf,
    fog: 0xefe2cf, fogNear: 120, fogFar: 400,
    sunElev: 32, sunColor: 0xffd9a8, sunPower: 2.8, exposure: 0.86, hemi: 0.48,
  },
  冬: {
    grass: 0xa9b4a8, turf: 0xc2cbbd, conifer: 0x40604f, broadleaf: 0x8b8f86, bush: 0x8a8e84,
    mtnNear: 0x6d7c74, mtnFar: 0x84999d, rock: 0xb5b5ae,
    skyTop: 0x6f92b4, skyMid: 0xaec6d8, skyHor: 0xeef4f7,
    fog: 0xeef4f7, fogNear: 110, fogFar: 360,
    sunElev: 30, sunColor: 0xf2f6ff, sunPower: 2.9, exposure: 0.92, hemi: 0.72,
  },
};

const SEASON_ORDER = ['春', '夏', '秋', '冬'];

/* ------------------------------------------------------------------ 场景 */
export function createScene(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;   // PCFSoft 在集显上逐像素太贵
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.5, 1600);

  // 天空：三段渐变 + 太阳光晕
  const skyU = {
    uTop: { value: SKY_TOP.clone() },
    uMid: { value: SKY_MID.clone() },
    uHor: { value: SKY_HOR.clone() },
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uNight: { value: 0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyU,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHor; uniform vec3 uSun;
      uniform float uNight;
      varying vec3 vDir;
      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -1.0, 1.0);
        float a = smoothstep(0.0, 0.42, h);
        float b = smoothstep(0.22, 0.95, h);
        // 白天
        vec3 col = mix(uHor, uMid, a);
        col = mix(col, uTop, b);
        float s = max(dot(d, normalize(uSun)), 0.0);
        col += vec3(1.0, 0.86, 0.62) * pow(s, 6.0) * 0.13;
        col += vec3(1.0, 0.94, 0.78) * pow(s, 90.0) * 0.55;
        col += vec3(1.0, 0.97, 0.88) * smoothstep(0.9994, 0.9999, s) * 2.2;
        if (h < 0.0) col = mix(uHor, vec3(0.62, 0.66, 0.62), smoothstep(0.0, -0.25, h));
        // 夜晚：深蓝夜空 + 星点
        // 注意：颜色是线性空间，会被 colorspace_fragment 转 sRGB 提亮，所以数值要压得很低
        vec3 nightTop = vec3(0.0016, 0.0026, 0.0075);
        vec3 nightMid = vec3(0.0040, 0.0068, 0.0190);
        vec3 nightHor = vec3(0.0140, 0.0220, 0.0420);
        vec3 ncol = mix(nightHor, nightMid, a);
        ncol = mix(ncol, nightTop, b);
        if (h < 0.0) ncol = mix(nightHor, vec3(0.0075, 0.0110, 0.0180), smoothstep(0.0, -0.25, h));
        if (uNight > 0.01 && h > -0.02) {
          vec2 grid = vec2(atan(d.z, d.x) * 26.0, asin(clamp(d.y, -1.0, 1.0)) * 26.0);
          vec2 cell = floor(grid);
          float rnd = hash21(cell);
          vec2 f = fract(grid) - 0.5;
          float core = smoothstep(0.055, 0.0, dot(f, f));
          float star = step(0.955, rnd) * core;
          float tw = 0.55 + 0.45 * sin(rnd * 220.0);
          ncol += vec3(0.75, 0.84, 1.0) * star * tw * 1.9 * smoothstep(-0.02, 0.20, h);
        }
        col = mix(col, ncol, clamp(uNight, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), skyMat);
  skyMesh.scale.setScalar(1300);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -1;
  scene.add(skyMesh);

  scene.fog = new THREE.Fog(0xdcecf6, 130, 430);

  // 光照
  const sunLight = new THREE.DirectionalLight(0xfff3dc, 3.0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 60;
  sunLight.shadow.camera.far = 520;
  const S = 110;
  Object.assign(sunLight.shadow.camera, { left: -S, right: S, top: S, bottom: -S });
  sunLight.shadow.camera.updateProjectionMatrix();
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.06;
  scene.add(sunLight, sunLight.target);

  const hemi = new THREE.HemisphereLight(0xa8c8ec, 0x5d6b44, 0.55);
  scene.add(hemi);

  // 环境反射：极简渐变立方
  const cv = document.createElement('canvas');
  cv.width = 16; cv.height = 64;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0.00, '#2c6cb4');
  g.addColorStop(0.45, '#8fc2e6');
  g.addColorStop(0.50, '#dcecf6');
  g.addColorStop(1.00, '#5d6b44');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 16, 64);
  const envTex = new THREE.CanvasTexture(cv);
  envTex.mapping = THREE.EquirectangularReflectionMapping;
  envTex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(envTex).texture;
  scene.environmentIntensity = 0.5;

  // 相机
  const cameraHome = new THREE.Vector3(38, 21, 44);
  camera.position.copy(cameraHome);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.85;
  controls.minDistance = 7;
  controls.maxDistance = 95;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(86);
  controls.target.set(0, 3, 0);
  controls.update();

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  /* ---------------- 季节应用 ---------------- */
  let currentSeason = null;

  function applySeason(name, materials) {
    const s = SEASONS[name];
    if (!s) return;
    currentSeason = name;

    const tint = (matName, hex) => {
      const m = materials?.[matName];
      if (m && m.color) m.color.setHex(hex);
    };
    tint('grass', s.grass);
    tint('turf', s.turf);
    tint('conifer', s.conifer);
    tint('broadleaf', s.broadleaf);
    tint('bush', s.bush);
    tint('mtn_near', s.mtnNear);
    tint('mtn_far', s.mtnFar);
    tint('rock', s.rock);

    if (materials?.water?.color) materials.water.color.setHex(0x2b7fae);

    skyU.uTop.value.setHex(s.skyTop);
    skyU.uMid.value.setHex(s.skyMid);
    skyU.uHor.value.setHex(s.skyHor);

    scene.fog.color.setHex(s.fog);
    scene.fog.near = s.fogNear;
    scene.fog.far = s.fogFar;

    sunLight.color.setHex(s.sunColor);
    sunLight.intensity = s.sunPower;
    renderer.toneMappingExposure = s.exposure;
    hemi.intensity = s.hemi;

    updateSun(0.42);
  }

  /* ---------------- 太阳位置（dayPhase 0..1 = 一次昼间） ---------------- */
  function updateSun(dayPhase) {
    const s = SEASONS[currentSeason] || SEASONS['春'];
    // 昼间弧线：日出偏东、正午最高、日落偏西
    const t = Math.max(0, Math.min(1, dayPhase));
    const elev = THREE.MathUtils.degToRad(s.sunElev) * Math.sin(Math.PI * t) + THREE.MathUtils.degToRad(4);
    // 弧线偏侧光：默认机位下景物受光、影子横向可见
    const azim = THREE.MathUtils.degToRad(120 + 140 * (t - 0.5));
    const dir = new THREE.Vector3().setFromSphericalCoords(1, Math.PI / 2 - elev, azim);
    skyU.uSun.value.copy(dir);
    sunLight.position.copy(dir).multiplyScalar(260);
    sunLight.target.position.set(0, 0, 0);
    sunLight.target.updateMatrixWorld();
    // 夜里压暗直射光
    const dayCurve = Math.sin(Math.PI * t);
    const dayLight = Math.max(0.06, Math.min(1, dayCurve * 1.35));
    const nf = Math.min(1, Math.max(0, 1 - dayCurve * 1.55));
    skyU.uNight.value = nf;
    sunLight.intensity = s.sunPower * dayLight;
    hemi.intensity = s.hemi * (0.35 + 0.65 * dayLight);
    scene.fog.color.setHex(s.fog).lerp(new THREE.Color(0x0a1018), nf * 0.95);
    // 环境 IBL 也要压暗，否则夜里山体和金属面还是亮的
    scene.environmentIntensity = 0.5 * (1 - nf * 0.9);
  }

  return {
    renderer, scene, camera, controls, sunLight, hemi, skyU,
    applySeason, updateSun,
    home: () => {
      camera.position.copy(cameraHome);
      controls.target.set(0, 3, 0);
      controls.update();
    },
    seasonList: SEASON_ORDER,
  };
}
