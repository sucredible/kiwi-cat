/* 우리집 고양이 키위: 털·눈 그리기, 움직임, 놀이, 소리.
   좌표는 X=오른쪽, Y=위, Z=화면 앞쪽. 1 = 약 10cm. */
(async () => {
"use strict";
const T = window.THREE;
const V3 = T.Vector3, Q4 = T.Quaternion;
const $ = (s) => document.querySelector(s);
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); };
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const v3 = (x = 0, y = 0, z = 0) => new V3(x, y, z);
const col = (h) => new T.Color(h);
const AX = v3(1), AY = v3(0, 1), AZ = v3(0, 0, 1);

/** 용수철: 목표값을 향해 자연스럽게 따라간다. f=빠르기, z=1이면 출렁임 없음 */
class Spring {
  constructor(x = 0, f = 2, z = 1) { this.x = this.t = x; this.v = 0; this.f = f; this.z = z; }
  step(dt) {
    const w = this.f * 6.283, n = Math.ceil(w * dt / 0.35), h = dt / n;   // 빠른 용수철은 잘게 나눠 계산해야 튕겨 나가지 않는다
    for (let i = 0; i < n; i++) { this.v += (w * w * (this.t - this.x) - 2 * this.z * w * this.v) * h; this.x += this.v * h; }
    return this.x;
  }
}

const canvas = $("#stage"), say = $("#say");
let renderer;
try {
  renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "default" });
} catch (e) {
  $("#load").textContent = "이 브라우저에서는 3D 화면을 열 수 없어요."; $("#door").remove();
  return;
}
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(26, 1, 0.5, 80);

/* ------------------------------------------------------------ 1. 모델 불러오기 */
const MODEL = window.CAT_MODEL;
const bytes = Uint8Array.from(atob(MODEL.glb), (c) => c.charCodeAt(0));
const loadPicture = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const pixels = (img) => {
  const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height).data;
};
const [gltf, imgColor, imgMask, imgWalk, imgWalkMask, imgTag] = await Promise.all([
  new Promise((ok, no) => new T.GLTFLoader().parse(bytes.buffer, "", ok, no)), ...["color", "mask", "walk", "walkMask", "tag"].map((k) => loadPicture(MODEL[k]))]);
MODEL.glb = "";
const model = gltf.scene;
scene.add(model);
model.updateMatrixWorld(true);
const meshes = {}, bones = {}, walkBones = {};      // walkBones: 네 발로 섰을 때 뼈가 놓이는 자리
model.traverse((o) => {
  if (o.isBone) { if (o.name.startsWith("w_")) walkBones[o.name.slice(2)] = o; else bones[o.name] = o; }
  if (o.isMesh) { meshes[o.material.name] = meshes[o.material.name] || []; meshes[o.material.name].push(o); o.frustumCulled = false; }
});

/* ------------------------------------------------------------ 2. 빛 */
const DAY = { key: col("#ffe9c4"), keyI: 2.75, sky: col("#a9d3d6"), skyI: 0.80, ground: col("#c99055"), groundI: 0.50, rim: col("#fff3dc"), rimI: 2.6, wall: col("#8fcabd"), floor: col("#7cbbae"), gobo: col("#fff0c4"), goboI: 0.62, env: 0.75 };
const NIGHT = { key: col("#a9c1f2"), keyI: 0.85, sky: col("#4a6690"), skyI: 0.50, ground: col("#1a2636"), groundI: 0.40, rim: col("#b5d0ff"), rimI: 3.6, wall: col("#1f4f63"), floor: col("#17404f"), gobo: col("#a8c8ff"), goboI: 0.60, env: 0.22 };
const KEY_DIR = v3(0.52, 0.66, 0.60).normalize(), RIM_DIR = v3(-0.62, 0.42, -0.66).normalize(), RIM2_DIR = v3(0.75, 0.35, -0.56).normalize();
const key = new T.DirectionalLight(0xffffff, 1);
key.position.copy(KEY_DIR).multiplyScalar(9).add(v3(0, 1.3, 0)); key.target.position.set(0, 1.3, 0);
key.castShadow = true; key.shadow.mapSize.set(1536, 1536); key.shadow.radius = 4; key.shadow.bias = -0.0008; key.shadow.normalBias = 0.02;
Object.assign(key.shadow.camera, { left: -3.6, right: 3.6, top: 3.4, bottom: -3.2, near: 1, far: 18 });
const rimLight = new T.DirectionalLight(0xffffff, 1); rimLight.position.copy(RIM_DIR);
const hemi = new T.HemisphereLight(0xffffff, 0xffffff, 1);
scene.add(key, key.target, rimLight, hemi);

const L = { uKeyDir: { value: KEY_DIR }, uKeyCol: { value: v3() }, uRimDir: { value: RIM_DIR }, uRim2Dir: { value: RIM2_DIR }, uRimCol: { value: v3() }, uSky: { value: v3() }, uGround: { value: v3() }, uNight: { value: 0 }, uTime: { value: 0 } };
const spots = Array.from({ length: 6 }, () => new T.Vector4());          // 바닥에 닿은 물건 밑의 그늘: x, z, 1/넓이, 진하기
const roomU = { uWall: { value: v3() }, uFloor: { value: v3() }, uGobo: { value: v3() }, uSpot: { value: spots }, tPaws: { value: null } };
const mixCol = (out, a, b, t, ai = 1, bi = 1) => { const i = lerp(ai, bi, t); out.set(lerp(a.r, b.r, t) * i, lerp(a.g, b.g, t) * i, lerp(a.b, b.b, t) * i); return out; };

// 이름표·코·눈에 비칠 작은 스튜디오
function studio() {
  const s = new T.Scene(); s.background = col("#5d8f8a");
  const box = (c, i, w, h, p) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: col(c).multiplyScalar(i), side: T.DoubleSide })); m.position.copy(p); m.lookAt(0, 0, 0); s.add(m); };
  box("#fff2d6", 14, 4, 5, KEY_DIR.clone().multiplyScalar(7)); box("#ffffff", 5, 3, 6, RIM_DIR.clone().multiplyScalar(7)); box("#ffffff", 4, 3, 6, RIM2_DIR.clone().multiplyScalar(7));
  box("#e0a03a", 1.2, 14, 14, v3(0, -5, 0)); box("#cfeae6", 1.6, 12, 12, v3(0, 7, 0));
  const pm = new T.PMREMGenerator(renderer); scene.environment = pm.fromScene(s, 0.02).texture;
}
studio(); canvas.addEventListener("webglcontextrestored", studio);

/* ------------------------------------------------------------ 3. 방 */
const SHADOW_GLSL = `
  float keyShadow( bool quick ) {
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
      if ( receiveShadow ) { DirectionalLightShadow s = directionalLightShadows[ 0 ];
        if ( quick ) { vec4 q = vDirectionalShadowCoord[ 0 ]; q.xyz /= q.w; q.z += s.shadowBias; return texture( directionalShadowMap[ 0 ], q.xyz ); }
        return getShadow( directionalShadowMap[ 0 ], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[ 0 ] ); }
    #endif
    return 1.0;
  }`;
/** 벽에 은은하게 깔리는 그림: 굴러간 털실 뭉치를 따라간 발자국. 방을 한 바퀴 도는 동안 네 번 되풀이된다 */
function pawWall() {
  const W = 2048, H = 1024, c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d", { willReadFrequently: true }), u = W / 26.7;
  g.fillStyle = "#000"; g.fillRect(0, 0, W, H); g.fillStyle = g.strokeStyle = "#fff"; g.lineCap = g.lineJoin = "round";
  const at = (x, y) => [(x + 13.35) * u, H - (y + 1.6) * u], dot = (x, y, a, b, r) => { g.beginPath(); g.ellipse(x, y, a, b, r, 0, 7); g.fill(); };
  const trail = (x) => 1.55 + 0.75 * Math.sin(x * 0.42 + 0.6) + 0.115 * (x + 11);
  for (let i = 0, x = -12.2; x < 4.0; i++, x += 1.36) {
    const y = trail(x), a = Math.atan2(trail(x + 0.1) - y, 0.1), side = (i % 2 ? 1 : -1) * 0.44, [px, py] = at(x - Math.sin(a) * side, y + Math.cos(a) * side);
    g.save(); g.translate(px, py); g.rotate(Math.PI / 2 - a + (i % 2 ? 0.12 : -0.12)); const k = u * 0.40;
    g.beginPath(); g.moveTo(0, -0.42 * k); g.bezierCurveTo(0.55 * k, -0.42 * k, 0.98 * k, 0.30 * k, 0.62 * k, 0.62 * k); g.bezierCurveTo(0.36 * k, 0.82 * k, 0.20 * k, 0.60 * k, 0, 0.60 * k); g.bezierCurveTo(-0.20 * k, 0.60 * k, -0.36 * k, 0.82 * k, -0.62 * k, 0.62 * k); g.bezierCurveTo(-0.98 * k, 0.30 * k, -0.55 * k, -0.42 * k, 0, -0.42 * k); g.fill();
    dot(-0.86 * k, -0.42 * k, 0.24 * k, 0.33 * k, -0.42); dot(-0.33 * k, -0.95 * k, 0.26 * k, 0.37 * k, -0.12); dot(0.33 * k, -0.95 * k, 0.26 * k, 0.37 * k, 0.12); dot(0.86 * k, -0.42 * k, 0.24 * k, 0.33 * k, 0.42); g.restore();
  }
  // 털실 뭉치와 풀린 실
  const [bx, by] = at(6.9, trail(6.0) + 0.55), r = 1.12 * u; g.lineWidth = 0.075 * u; g.beginPath(); g.arc(bx, by, r, 0, 7); g.stroke(); g.save(); g.beginPath(); g.arc(bx, by, r, 0, 7); g.clip();
  for (const [a, n] of [[0.5, 5], [-0.75, 5], [1.9, 4]]) for (let i = 0; i < n; i++) { g.save(); g.translate(bx, by); g.rotate(a); g.beginPath(); g.ellipse(0, (i - (n - 1) / 2) * r * 0.24 + r * 0.30, r * 1.05, r * 0.62, 0, Math.PI, 2 * Math.PI); g.stroke(); g.restore(); } g.restore();
  g.beginPath(); for (let i = 0; i <= 90; i++) { const t = i / 90, x = lerp(5.9, 0.6, t), [px, py] = at(x + 0.42 * Math.sin(t * 15), trail(x) - 0.95 - 0.36 * Math.cos(t * 15) * sstep(0, 0.2, t) + 0.55 * sstep(0.22, 0, t)); if (i) g.lineTo(px, py); else g.moveTo(px, py); } g.stroke();
  const d = g.getImageData(0, 0, W, H).data, out = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[(H - 1 - y) * W + x] = d[(y * W + x) * 4];
  const t = new T.DataTexture(out, W, H, T.RedFormat, T.UnsignedByteType); t.wrapS = T.RepeatWrapping; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}
roomU.tPaws.value = pawWall();
const withLights = (u) => { const o = T.UniformsUtils.clone(T.UniformsLib.lights); return Object.assign(o, u); };
{
  const p = [new T.Vector2(0.001, -0.47), new T.Vector2(6, -0.47), new T.Vector2(13, -0.47)];
  for (let i = 0; i <= 16; i++) { const a = i / 16 * Math.PI / 2; p.push(new T.Vector2(13 + Math.sin(a) * 7, 6.53 - Math.cos(a) * 7)); }
  p.push(new T.Vector2(20, 24), new T.Vector2(0.001, 24));
  const room = new T.Mesh(new T.LatheGeometry(p, 96), new T.ShaderMaterial({
    side: T.BackSide, lights: true, uniforms: withLights({ ...L, ...roomU }),      // 좁은 화면에서는 카메라가 벽 밖으로 물러나므로 안쪽 면만 그린다
    vertexShader: `#include <common>
      #include <shadowmap_pars_vertex>
      varying vec3 vW;
      void main() { vec3 transformedNormal = normalMatrix * normal; vec4 worldPosition = modelMatrix * vec4( position, 1. ); vW = worldPosition.xyz; vec4 mvPosition = viewMatrix * worldPosition; gl_Position = projectionMatrix * mvPosition;
        #include <shadowmap_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <packing>
      #include <lights_pars_begin>
      #include <shadowmap_pars_fragment>
      uniform vec3 uWall, uFloor, uGobo, uKeyCol, uSky; uniform float uNight, uTime; uniform vec4 uSpot[ 6 ]; uniform sampler2D tPaws; varying vec3 vW;
      ${SHADOW_GLSL}
      float bar( float x, float w, float b ) { return smoothstep( w, w + b, abs( x ) ); }
      float pane( vec2 p, float b ) { // 창살이 있는 창문 모양 빛
        float in_ = smoothstep( b, -b, abs( p.x ) - 3.3 ) * smoothstep( b, -b, abs( p.y ) - 4.4 );
        return in_ * bar( p.x, .10, b ) * bar( p.y - 1.4, .10, b ) * bar( p.y + 1.6, .10, b ); }
      void main() {
        float up = smoothstep( -.3, 7., vW.y );
        vec3 c = mix( uFloor, uWall, up );
        float r = length( vW.xz - vec2( 0., -1. ) );
        c *= mix( 1.12, .74, smoothstep( 1., 17., r ) * ( 1. - up * .75 ) ) * mix( 1., .80, smoothstep( 6., 18., vW.y ) );
        float back = smoothstep( -9., -14., vW.z );
        // 벽지의 발자국: 방 둘레를 따라 감고, 바닥에서 벽으로 휘는 곳부터 나타난다
        vec2 pw = vec2( fract( atan( vW.x, -vW.z ) / 1.5708 + .5 ), ( vW.y + 1.6 ) / 13.35 );
        float paw = texture2D( tPaws, pw ).r * smoothstep( -.42, .5, vW.y ) * step( pw.y, .99 );
        c = mix( c, c * mix( 1.13, 1.42, uNight ) + mix( vec3( .012 ), vec3( .004, .010, .014 ), uNight ), paw );
        vec2 g = vec2( vW.x + 5.9 + ( vW.y - 6. ) * .34, vW.y - 5.6 );
        float sway = sin( uTime * .5 + vW.y * .7 ) * .03;
        c += uWall * uGobo * pane( g + sway, .34 ) * back * 1.35;
        c += uGobo * uWall * .20 * exp( -dot( g, g ) * .02 ) * back;
        float sh = keyShadow( false );
        float ao = 1. - .55 * exp( -pow2( max( length( vW.xz - vec2( 0., -.05 ) ) - 1.55, 0. ) ) * 2.2 ) * ( 1. - smoothstep( -.4, .6, vW.y ) );
        if ( vW.y < -.3 ) for ( int i = 0; i < 6; i ++ ) { vec2 d = vW.xz - uSpot[ i ].xy; ao *= 1. - uSpot[ i ].w * exp( - dot( d, d ) * uSpot[ i ].z ); }
        c *= ao * mix( mix( vec3( .55, .62, .72 ), vec3( .72, .78, .9 ), uNight ), vec3( 1. ), sh );
        gl_FragColor = vec4( c, 1. );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb += ( fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - .5 ) / 200.;
      }`,
  }));
  room.receiveShadow = true; scene.add(room);
}

/* ------------------------------------------------------------ 4. 털: 얇은 껍질을 겹쳐 한 올 한 올 그린다 */
function cellTexture(size, cells, seed) {           // R 높이, G 중심까지 거리, B 무작위, A 무작위
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const n = cells * cells, cx = new Float32Array(n), cy = new Float32Array(n), h = new Float32Array(n), b = new Float32Array(n), a = new Float32Array(n);
  for (let i = 0; i < n; i++) { cx[i] = rnd() * 0.9 + 0.05; cy[i] = rnd() * 0.9 + 0.05; h[i] = rnd(); b[i] = rnd(); a[i] = rnd(); }
  const d = new Uint8Array(size * size * 4), k = cells / size, off = new Float32Array(size * size * 2);
  for (let y = 0, o = 0; y < size; y++) for (let x = 0; x < size; x++, o += 4) {
    const u = (x + 0.5) * k, v = (y + 0.5) * k, iu = Math.floor(u), iv = Math.floor(v); let best = 9, bi = 0, bx = 0, by = 0;
    for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const q = ((iv + j + cells) % cells) * cells + ((iu + i + cells) % cells), dx = iu + i + cx[q] - u, dy = iv + j + cy[q] - v, r = dx * dx + dy * dy;
      if (r < best) { best = r; bi = q; bx = dx; by = dy; }
    }
    d[o] = h[bi] * 255; d[o + 1] = Math.min(1, Math.sqrt(best) * 1.35) * 255; d[o + 2] = b[bi] * 255; d[o + 3] = a[bi] * 255; off[o / 2] = bx; off[o / 2 + 1] = by;
  }
  return { d, off };
}
function dataTex(d, size, repeat = true, srgb = false) {
  const t = new T.DataTexture(d, size, size, T.RGBAFormat, T.UnsignedByteType);
  t.wrapS = t.wrapT = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
  if (srgb) t.colorSpace = T.SRGBColorSpace; t.needsUpdate = true; return t;
}
const strand = dataTex(cellTexture(512, 100, 7).d, 512);
const clumpSrc = cellTexture(256, 22, 91);
for (let i = 0; i < 256 * 256; i++) { clumpSrc.d[i * 4] = clamp(clumpSrc.off[i * 2] * 0.5 + 0.5) * 255; clumpSrc.d[i * 4 + 1] = clamp(clumpSrc.off[i * 2 + 1] * 0.5 + 0.5) * 255; }
const clump = dataTex(clumpSrc.d, 256);
const coatOf = (color, mask) => {                   // 색(RGB)과 털 길이(A)를 한 장에 담는다
  const c = pixels(color), m = pixels(mask), n = color.width, d = new Uint8Array(c.length);
  for (let i = 0; i < c.length; i += 4) { d[i] = c[i]; d[i + 1] = c[i + 1]; d[i + 2] = c[i + 2]; d[i + 3] = clamp((m[i + 1] / 255 - 0.46) / 0.48) * 255; }
  return dataTex(d, n, false, true);
};

const furU = withLights({ ...L, tCoat: { value: coatOf(imgColor, imgMask) }, uFade: { value: 1 }, tStrand: { value: strand }, tClump: { value: clump }, uBreath: { value: 0 }, uPuff: { value: 0 }, uWind: { value: 0 }, uGleam: { value: -9 }, uSwell: { value: 1 } });
const FUR_VERT = `
  attribute float aLayer; attribute float _furlen; attribute vec3 _flow; attribute float _ao;
  #ifdef WALK
    const vec4 aComb = vec4( 0. ); const float aBody = 1., aGroom = 0.;
  #else
    attribute vec4 aComb; attribute float aBody, aGroom;             // aGroom: 빗은 정도 0~1
  #endif
  uniform float uTime, uBreath, uPuff, uWind, uSwell;
  varying vec2 vUv; varying float vH, vAo, vBody, vG; varying vec3 vN, vT, vW;
  vec3 furShape( float h, out vec3 tangent, out float len ) {
    vec3 p = position; float puff = clamp( uPuff, 0., 1. ), g = aGroom * ( 1. - puff ); vG = g;
    #ifndef WALK
      p.x *= 1. - .11 * ( 1. - uSwell ) * aBody * smoothstep( 1.55, 1.05, p.y );      // 막 앉은 몸은 선 몸만큼 갸름했다가 폭신하게 퍼진다
    #endif
    float chest = exp( -pow2( ( p.y - 1.1 ) / .55 ) ) * smoothstep( -1.25, -.85, p.z );
    p += normal * chest * uBreath;
    float tail = smoothstep( -1.05, -1.6, p.z );
    len = _furlen * ( 1. + uPuff * ( .22 + tail * .75 ) ) * ( 1. - .12 * g );
    vec3 jit = sin( position.yzx * vec3( 23., 19., 21. ) + sin( position.zxy * vec3( 13., 17., 11. ) ) * 2.2 );
    vec3 wind = sin( uTime * 1.7 + position * 3.1 ) * uWind;
    vec3 dir = _flow * mix( mix( .80, 1.15, g ), .25, puff ) + jit * mix( .13, .012, g ) + wind * ( 1. - .5 * g ) + aComb.xyz;
    dir -= normal * dot( dir, normal );
    float lift = ( 1. - .5 * clamp( aComb.w, 0., 1. ) ) * mix( 1., .72, g );
    vec3 off = normal * h * lift + dir * h * h * .85;
    off *= h / max( length( off ), 1e-4 );
    tangent = normalize( normal * lift + dir * ( .35 + 1.7 * h ) );
    return p + off * len * ( 1. - .22 * clamp( aComb.w, 0., 1. ) );
  }`;
const furMat = new T.ShaderMaterial({
  lights: true, uniforms: furU, transparent: true, depthWrite: true,   // 안쪽 겹부터 바깥으로 차례로 덧그린다
  vertexShader: `#include <common>
    #include <skinning_pars_vertex>
    #include <shadowmap_pars_vertex>
    ${FUR_VERT}
    void main() {
      vUv = uv; vH = aLayer; vAo = _ao; vBody = aBody; vec3 tangent; float len;
      vec3 transformed = furShape( aLayer, tangent, len );
      mat4 sk = skinWeight.x * getBoneMatrix( skinIndex.x ) + skinWeight.y * getBoneMatrix( skinIndex.y ) + skinWeight.z * getBoneMatrix( skinIndex.z ) + skinWeight.w * getBoneMatrix( skinIndex.w );
      sk = bindMatrixInverse * sk * bindMatrix;
      vec4 worldPosition = modelMatrix * sk * vec4( transformed, 1. );
      vN = normalize( mat3( modelMatrix ) * mat3( sk ) * normal ); vT = normalize( mat3( modelMatrix ) * mat3( sk ) * tangent );
      vW = worldPosition.xyz; vec4 mvPosition = viewMatrix * worldPosition; vec3 transformedNormal = mat3( viewMatrix ) * vN;
      gl_Position = projectionMatrix * mvPosition;
      #include <shadowmap_vertex>
    }`,
  fragmentShader: `#include <common>
    #include <packing>
    #include <lights_pars_begin>
    #include <shadowmap_pars_fragment>
    uniform sampler2D tCoat, tStrand, tClump; uniform vec3 uKeyDir, uKeyCol, uRimDir, uRim2Dir, uRimCol, uSky, uGround;
    uniform float uFade, uGleam; varying vec2 vUv; varying float vH, vAo, vBody, vG; varying vec3 vN, vT, vW;
    ${SHADOW_GLSL}
    float strandSpec( vec3 T_, vec3 H, float p ) { float d = dot( T_, H ); return pow( max( 1. - d * d, 0. ), p ); }
    void main() {
      if ( uFade < 1. && vBody > .5 ) { // 선 몸 ↔ 앉은 몸: 점묘로 엇갈리게 바꾼다
        float n = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) );
        #ifdef WALK
          if ( n < uFade ) discard;
        #else
          if ( n >= uFade ) discard;
        #endif
      }
      vec4 coat = texture2D( tCoat, vUv );
      vec4 cl = texture2D( tClump, vUv * 5.2 );
      vec2 suv = vUv * 6.6 + ( cl.rg * 2. - 1. ) * vH * vH * .055 * ( 1. - .9 * vG );
      vec4 st = texture2D( tStrand, suv );
      float alpha = 1., tip = 0.;
      if ( vH > .001 ) {
        float top = mix( mix( .50, .74, vG ), 1., st.r ) * mix( mix( .72, .92, vG ), 1., cl.b ) * coat.a * smoothstep( .08, .34, coat.a );
        tip = vH / max( top, .001 );
        if ( tip > 1. ) discard;
        float rad = .90 * pow( 1. - tip, mix( .62, .42, vG ) ) + .05, fw = clamp( fwidth( st.g ), .02, .35 );
        alpha = smoothstep( rad + fw * .5, rad - fw * .5, st.g );
        if ( alpha < .20 ) discard;
      }
      vec3 V = normalize( cameraPosition - vW ), N = normalize( vN );
      float messy = 1. - .5 * vG; vec3 T_ = normalize( vT + N * ( st.b - .5 ) * .22 * messy + ( st.a - .5 ) * .20 * messy * cross( N, vT ) );
      float skin = 1. - smoothstep( .02, .25, coat.a );
      float depth = mix( smoothstep( 0., .95, vH ), 1., skin );
      vec3 base = coat.rgb; float lum = dot( base, vec3( .33 ) ), white = smoothstep( .10, .55, lum );
      base *= mix( 1., mix( .86, 1.14, st.b ), ( 1. - skin ) * messy ) * mix( 1., .84, white );
      vec3 occ = mix( mix( vec3( .20, .19, .23 ), vec3( .36, .33, .37 ), white ), vec3( 1. ), depth );
      bool deep = vH > .001 && vH < .42;                    // 거의 가려지는 안쪽 겹은 간단히만 계산한다
      float sh = keyShadow( deep );
      float ndl = dot( N, uKeyDir ), wrap = clamp( ( ndl + .42 ) / 1.42, 0., 1. ); wrap *= mix( .6, 1., wrap );
      float tl = dot( T_, uKeyDir ); wrap *= mix( .72, 1.12, sqrt( max( 1. - tl * tl, 0. ) ) );
      float ao = mix( .22, 1., mix( vAo, pow( vAo, .30 ), skin ) );
      vec3 amb = mix( uGround, uSky, N.y * .5 + .5 ) * ao;
      vec3 c = base * occ * ( uKeyCol * wrap * mix( .10, 1., sh ) * mix( .75, 1., vAo ) + amb );
      if ( ! deep ) {
      // 결을 따라 흐르는 윤기
      vec3 H = normalize( uKeyDir + V ); float lit = clamp( ndl * 1.4 + .35, 0., 1. ) * mix( .15, 1., sh ) * depth;
      vec3 sheen = mix( vec3( .60, .70, .86 ), vec3( 1. ), white );
      float ndh = clamp( dot( N, H ), 0., 1. ), gloss = vG * ( 1. - skin ) * mix( 1., .35, white ) * ( .30 + 1.4 * st.b );   // 빗은 털은 올마다 조금씩 다르게 빛난다
      c += sheen * uKeyCol * ( strandSpec( T_, H, mix( 42., 110., vG ) ) * ( .040 + .240 * gloss ) + strandSpec( normalize( T_ + N * .25 ), H, mix( 9., 16., vG ) ) * ( .016 + .025 * gloss ) ) * mix( 1., 1.4 * pow( ndh, 7. ), vG ) * lit * ( 1. - skin * .6 );
      c += sheen * uKeyCol * exp( - pow2( ( vW.y + vW.x * .35 - uGleam ) * 4. ) ) * vG * .10 * lit;   // 다 빗었을 때 한 번 훑고 지나가는 반짝임
      vec3 skyH = normalize( vec3( 0., 1., .15 ) + V );
      c += sheen * uSky * strandSpec( T_, skyH, mix( 18., 46., vG ) ) * ( .040 + .090 * gloss ) * mix( 1., pow( clamp( dot( N, skyH ), 0., 1. ), 4. ), vG ) * ao * depth * ( 1. - skin );
      // 뒤에서 비치는 빛이 털 끝에 맺힌다
      float fr = 1. - clamp( dot( N, V ), 0., 1. ), edge = pow( fr, 2.6 ) * depth;
      float r1 = clamp( dot( N, uRimDir ) * .75 + .45, 0., 1. ), r2 = clamp( dot( N, uRim2Dir ) * .75 + .40, 0., 1. );
      c += ( base * .9 + mix( .050, .10, white ) ) * uRimCol * edge * ( r1 * 1.15 + r2 * .8 ) * mix( .4, 1., vAo );
      c += skin * base * ( uRimCol * .16 + uKeyCol * .16 ) * mix( .5, 1., sh );
      c += skin * vec3( 1., .92, .9 ) * uKeyCol * pow( clamp( dot( N, H ), 0., 1. ), 40. ) * .05 * sh;
      }
      gl_FragColor = vec4( c, alpha );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

const furSrc = meshes.Fur[0], skel = furSrc.skeleton, G0 = furSrc.geometry;
// 목걸이를 경계로 머리·꼬리 삼각형을 앞쪽에 모은다. 걸을 때는 거기까지만 그리고 목 아래는 걷는 몸이 맡는다
const bodyTag = new Float32Array(G0.attributes.position.count); let headCount = 0;
{
  const p = G0.attributes.position, si = G0.attributes.skinIndex, old = G0.index.array, head = [], body = [];
  for (let i = 0; i < p.count; i++) bodyTag[i] = skel.bones[si.getX(i)].name.startsWith("tail") ? -1 : -((p.getY(i) - 1.69) + (p.getZ(i) - 0.15) * 0.36) / 1.063;
  for (let i = 0; i < old.length; i += 3) (Math.max(bodyTag[old[i]], bodyTag[old[i + 1]], bodyTag[old[i + 2]]) < 0.045 ? head : body).push(old[i], old[i + 1], old[i + 2]);
  headCount = head.length; G0.setIndex(new T.BufferAttribute(new old.constructor([...head, ...body]), 1)); for (let i = 0; i < p.count; i++) bodyTag[i] = bodyTag[i] > 0 ? 1 : 0;
}
for (let i = 0, p = G0.attributes.position, f = G0.attributes._furlen; i < p.count; i++) if (p.getZ(i) > 0.4) f.setX(i, f.getX(i) * lerp(0.45, 1, sstep(0.22, 0.36, Math.hypot(p.getX(i), p.getY(i) - 1.13)))); // 이름표에 눌린 가슴 털은 짧다. 그래야 글자를 뚫고 나오지 않는다
const comb = new T.BufferAttribute(new Float32Array(G0.attributes.position.count * 4), 4); comb.setUsage(T.DynamicDrawUsage);
const groom = new T.BufferAttribute(new Float32Array(G0.attributes.position.count), 1); groom.setUsage(T.DynamicDrawUsage);
const MAXL = 34, layerAttr = new T.InstancedBufferAttribute(new Float32Array(MAXL), 1), coats = [];
/** 메시 하나에 털옷을 입힌다: 겹겹이 그릴 껍질과, 털 절반 두께만큼 부풀린 그림자 */
function dress(src, mat, skeleton, extra) {
  const geo = new T.InstancedBufferGeometry(); geo.index = src.geometry.index; for (const k in src.geometry.attributes) geo.setAttribute(k, src.geometry.attributes[k]); for (const k in extra) geo.setAttribute(k, extra[k]); geo.setAttribute("aLayer", layerAttr);
  const m = new T.SkinnedMesh(geo, mat); m.bind(skeleton, src.bindMatrix); m.frustumCulled = false; m.receiveShadow = true; furSrc.parent.add(m); coats.push(geo);
  src.material = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false }); src.castShadow = true;
  src.customDepthMaterial = new T.MeshDepthMaterial({ side: T.DoubleSide });
  src.customDepthMaterial.onBeforeCompile = (s) => { s.vertexShader = "attribute float _furlen;\n" + s.vertexShader.replace("#include <begin_vertex>", "vec3 transformed = position + normal * _furlen * .45;"); };
  return m;
}
/** 털 겹 수. 살갗 바로 위는 어차피 가려지므로 건너뛰고 끝 쪽에 촘촘히 둔다 */
function setLayers(n) { for (let i = 0; i < n; i++) layerAttr.array[i] = i ? lerp(0.16, 1, (i - 1) / (n - 2)) : 0; layerAttr.needsUpdate = true; for (const g of coats) g.instanceCount = n; }
const fur = dress(furSrc, furMat, skel, { aComb: comb, aGroom: groom, aBody: new T.BufferAttribute(bodyTag, 1) });

/* ------------------------------------------------------------ 5. 눈 */
const EYE_R = 0.25, EYE_ROLL = 4 * Math.PI / 180, EYE_YAW = 13 * Math.PI / 180;
const eyeMats = {};
for (const m of meshes.Eye) {
  const s = m.name.includes("_L") ? 1 : -1;
  const u = { ...L, uPupil: { value: 0.35 }, uRoll: { value: -EYE_ROLL * s }, uToLid: { value: new T.Matrix3() }, uLids: { value: new T.Vector2(0.9, -0.8) } };
  m.material = eyeMats[s] = new T.ShaderMaterial({
    uniforms: u,
    vertexShader: `varying vec3 vP, vW, vCam; varying mat3 vRot;
      void main() { vP = position / ${EYE_R.toFixed(3)}; vec4 w = modelMatrix * vec4( position, 1. ); vW = w.xyz; vRot = mat3( modelMatrix ); vCam = ( inverse( modelMatrix ) * vec4( cameraPosition, 1. ) ).xyz / ${EYE_R.toFixed(3)}; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `#include <common>
      uniform vec3 uKeyDir, uKeyCol, uSky, uGround; uniform float uPupil, uRoll, uNight, uTime; uniform mat3 uToLid; uniform vec2 uLids;
      varying vec3 vP, vW, vCam; varying mat3 vRot;
      float h1( float n ) { return fract( sin( n ) * 43758.5453 ); }
      float n1( float x ) { float i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f ); return mix( h1( i ), h1( i + 1. ), f ); }
      float box( vec2 p, vec2 b, float s ) { vec2 d = abs( p ) - b; return smoothstep( s, -s, max( d.x, d.y ) ); }
      void main() {
        vec3 n = normalize( vP ), v = normalize( vCam - vP );
        vec3 rd = refract( -v, n, 1. / 1.34 );
        float t = ( .56 - n.z ) / min( rd.z, -.08 ); vec2 q = ( n + rd * t ).xy;
        if ( n.z < .30 ) q = n.xy * 1.2;
        float cr = cos( uRoll ), sr = sin( uRoll ); q = mat2( cr, -sr, sr, cr ) * q;
        float r = length( q ) / .86, a = atan( q.y, q.x );
        // 홍채: 실핏줄 같은 결 + 금빛에서 연두로
        float fib = n1( a * 34. + 80. ) * .5 + n1( a * 71. + r * 3. + 20. ) * .3 + n1( a * 15. + 9. ) * .35;
        float fold = .5 + .5 * sin( r * 21. + fib * 3. );
        vec3 iris = mix( vec3( .95, .60, .06 ), vec3( .52, .68, .10 ), smoothstep( .18, .66, r + ( fib - .5 ) * .22 ) );
        iris = mix( iris, vec3( .20, .42, .12 ), smoothstep( .58, .95, r ) );
        iris *= .50 + .85 * fib; iris *= .90 + .16 * fold;
        iris *= mix( 1., .10, smoothstep( .80, 1.0, r ) );
        // 동공: 세로로 긴 틈 ↔ 동그라미
        float dil = smoothstep( .10, .60, uPupil ), ph = mix( .66, .62, dil ) * .86, k = max( 1. - pow2( q.y / ph ), 0. );
        float w = uPupil * .86 * pow( k, mix( .95, .5, dil ) );
        float fw = fwidth( q.x ) * 1.2 + .012, pupil = smoothstep( fw, -fw, abs( q.x ) - w ) * step( .0001, k );
        float halo = smoothstep( .16, 0., abs( q.x ) - w ) * ( 1. - pupil ) * step( .0001, k );
        iris = mix( iris, vec3( 1., .74, .16 ), halo * .35 );
        vec3 Lk = normalize( uKeyDir * vRot ), lidN = uToLid * n;
        float caustic = pow( clamp( dot( normalize( vec3( q, .28 ) ), normalize( vec3( -Lk.xy, .25 ) ) ), 0., 1. ), 2.2 );
        vec3 N = normalize( vRot * n ), V = normalize( cameraPosition - vW );
        float el = atan( lidN.y, lidN.z ), lidAO = smoothstep( -.10, .34, uLids.x - el ) * smoothstep( -.05, .20, el - uLids.y );
        vec3 light = uKeyCol * ( .20 + .34 * caustic ) + uSky * .62 + uGround * .3;
        vec3 c = iris * light * mix( .28, 1., lidAO );
        c = mix( c, vec3( .004, .004, .006 ), pupil );
        // 어둠 속에서 되비치는 빛
        float core = exp( -dot( q, q ) * 11. );
        c += uNight * ( pupil * mix( vec3( .01, .20, .10 ), vec3( .34, 1.35, .62 ), core ) * ( .92 + .08 * sin( uTime * 1.3 ) ) + ( 1. - pupil ) * iris * .62 * lidAO );
        // 각막에 비친 창문
        vec3 R = reflect( -V, N ), rx = normalize( cross( vec3( 0., 1., 0. ), uKeyDir ) ), ry = cross( uKeyDir, rx );
        vec2 g = vec2( dot( R, rx ), dot( R, ry ) ) / max( dot( R, uKeyDir ), .05 );
        float win = box( g, vec2( .27, .33 ), .035 ) * smoothstep( .022, .045, abs( g.x ) ) * smoothstep( .022, .045, abs( g.y ) ) * step( 0., dot( R, uKeyDir ) );
        float fres = .03 + .60 * pow( 1. - clamp( dot( N, V ), 0., 1. ), 4. );
        vec3 env = mix( uGround * .5, uSky * 1.25, smoothstep( -.3, .8, R.y ) );
        c += env * fres * lidAO + win * mix( vec3( 1.5, 1.42, 1.25 ), vec3( .75, .9, 1.25 ), uNight ) * lidAO;
        c += ( smoothstep( .9935, .9965, dot( R, normalize( vec3( -.42, -.30, .86 ) ) ) ) * .42 + pow( max( dot( R, normalize( vec3( -.42, -.30, .86 ) ) ), 0. ), 60. ) * .06 ) * ( uSky + uKeyCol * .12 ) * lidAO;
        c += smoothstep( .10, .0, el - uLids.y ) * ( uSky + uKeyCol * .12 ) * .22;
        gl_FragColor = vec4( c, 1. );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/* ------------------------------------------------------------ 6. 나머지 재질 */
const phys = (o) => new T.MeshPhysicalMaterial(o);
const paint = (n, m) => (meshes[n] || []).forEach((o) => { o.material = m; });
paint("Nose", phys({ color: "#d86f6c", roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.3 }));
paint("Lip", phys({ color: "#4a2620", roughness: 0.55 }));
paint("Tongue", phys({ color: "#f07f8c", roughness: 0.36, clearcoat: 0.5, clearcoatRoughness: 0.35 }));
paint("Tooth", phys({ color: "#fff9ec", roughness: 0.25 }));
const padMat = phys({ color: "#f39a9b", roughness: 0.46, sheen: 0.6, sheenColor: col("#ffd2cc") }); paint("Pad", padMat);
const whiskerMat = phys({ color: "#fffdf8", roughness: 0.35, emissive: "#8d938f", emissiveIntensity: 0.25 }); paint("Whisker", whiskerMat);
paint("Collar", phys({ color: "#d3302a", roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.4 }));
const goldMat = phys({ color: "#f6bd3f", metalness: 1, roughness: 0.20 }); paint("Gold", goldMat);
const tagTex = new T.Texture(imgTag); tagTex.colorSpace = T.SRGBColorSpace; tagTex.flipY = false; tagTex.anisotropy = 8; tagTex.needsUpdate = true;
paint("TagFace", phys({ map: tagTex, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.18 }));
paint("TagSkin", phys({ color: "#7b5631", roughness: 0.72, sheen: 0.5, sheenColor: col("#c79a66") }));
paint("TagInk", phys({ color: "#54361b", roughness: 0.6 })); paint("TagSeed", phys({ color: "#17110f", roughness: 0.22, clearcoat: 0.7 }));
const felt = (c, k = 0.5) => phys({ color: c, roughness: 0.95, sheen: k, sheenRoughness: 0.5, sheenColor: col(c).lerp(col("#ffffff"), 0.5) });
paint("Yarn", felt("#d8432d", 0.4)); paint("BallA", phys({ color: "#f9ecd0", roughness: 0.38, clearcoat: 0.3 })); paint("BallB", phys({ color: "#d8382f", roughness: 0.38, clearcoat: 0.3 })); paint("BallC", phys({ color: "#f2b63a", roughness: 0.38, clearcoat: 0.3 }));
paint("Fish", felt("#2c6fbd", 0.35)); paint("FishTrim", felt("#fff1d6", 0.2)); paint("Mouse", felt("#838c99", 0.35)); paint("MousePink", felt("#f0999a", 0.3)); paint("Bead", phys({ color: "#1a1518", roughness: 0.2, clearcoat: 0.6 }));
paint("BrushWood", phys({ color: "#c58443", roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.3 })); paint("BrushPad", phys({ color: "#fff3df", roughness: 0.6 })); paint("BrushPin", phys({ color: "#5a4a44", roughness: 0.4 }));
const seat = { value: 0 };                                       // 고양이가 앉은 만큼 방석 가운데가 어두워진다
const cushMat = phys({ color: "#d98a1e", roughness: 0.95, sheen: 0.35, sheenRoughness: 0.5, sheenColor: col("#ffc766") }); paint("Cushion", cushMat);
paint("Piping", phys({ color: "#f8e6c2", roughness: 0.8 }));
cushMat.onBeforeCompile = (s) => { // 고양이 엉덩이 밑은 어둡게, 천은 도톰한 결로
  s.uniforms.uSeat = seat;
  s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vCP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvCP = position;");
  s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vCP; uniform float uSeat;")
    .replace("#include <color_fragment>", `#include <color_fragment>
      float cr_ = length( vec2( vCP.x * .92, ( vCP.z + .25 ) * .82 ) ); diffuseColor.rgb *= mix( mix( .86, .30, uSeat ), 1., smoothstep( .55, 1.38, cr_ ) );
      vec2 wv = vec2( atan( vCP.z, vCP.x ) * 120., length( vCP.xz ) * 62. ); diffuseColor.rgb *= .93 + .07 * sin( wv.x ) * sin( wv.y );`);
};
for (const n of ["Nose", "Tongue", "Collar", "Gold", "TagFace", "TagSkin", "Cushion", "Piping", "Pad", "Yarn", "BallA", "BallB", "BallC", "Fish", "FishTrim", "Mouse", "MousePink", "BrushWood", "BrushPad"]) for (const m of meshes[n] || []) { m.receiveShadow = n !== "Nose"; m.castShadow = n !== "Pad" && n !== "Tongue"; }

/* 소품: 방석 둘레에 늘어놓는다. 세로로 긴 화면은 옆이 좁으니 방석 앞쪽으로 모은다. 키위가 걸어오는 오른쪽 뒤는 비워 둔다 */
const props = [ // 이름, 넓은 화면 [x, z, 돌린 각도], 좁은 화면, 높이, 크기, 그늘 반지름
  ["Yarn", [2.62, 0.95, -0.5], [1.30, 3.05, -2.2], -0.47, 1, 0.42], ["Ball", [-2.62, 1.05, 0.4], [-1.42, 2.75, 0.4], -0.47, 1, 0.30], ["Fish", [-1.46, 0.62, 0.55], [-1.36, 0.86, 0.75], 0.07, 0.92, 0],
  ["Mouse", [2.12, 2.02, 2.5], [0.10, 3.45, 2.7], -0.47, 0.85, 0.24], ["Yarn2", [-3.15, -1.35, 2.4], [-1.95, -2.7, 2.4], -0.47, 0.74, 0.32]].map(([name, wide, tall, y, size, r]) => {
  let o = model.getObjectByName(name); if (!o) { o = scene.getObjectByName("Yarn").clone(); o.traverse((m) => { if (m.isMesh) m.material = felt("#fbe9c4", 0.3); }); }   // 두 번째 뭉치는 색만 다르다
  scene.add(o); o.scale.setScalar(size); return { o, wide, tall, y, r: r * size };
});
for (const m of ["Cushion"]) scene.add(model.getObjectByName(m));
const brush = model.getObjectByName("Brush"); scene.add(brush); brush.visible = false;
function placeProps(aspect) {
  const k = sstep(0.80, 1.25, aspect);
  props.forEach(({ o, wide, tall, y, r }, i) => { const x = lerp(tall[0], wide[0], k), z = lerp(tall[1], wide[1], k); o.position.set(x, y, z); o.rotation.set(0, lerp(tall[2], wide[2], k), 0); spots[i + 1].set(x, z, r ? 0.9 / (r * r) : 1, r ? 0.62 : 0); });
  const ball = props[1].o; ball.rotation.set(0.5, 0.4, 0.75, "YXZ"); // 줄무늬가 비스듬히 보이게
}

/* ------------------------------------------------------------ 7. 뼈대 다루기
   모든 회전은 '처음 자세에서 얼마나 돌렸나'로 적는다. yaw=좌우, up=위아래, roll=갸웃 */
const R = {};
for (const n in bones) {
  const b = bones[n], P = b.parent.getWorldQuaternion(new Q4());
  R[n] = { b, W: b.getWorldQuaternion(new Q4()), Pi: P.invert(), p: b.position.clone(), b0: b.quaternion.clone(), w: b.getWorldPosition(v3()) }; R[n].d = v3(0, 1, 0).applyQuaternion(R[n].W);
}
// 네 발로 섰을 때 뼈의 자리(w)와, 앉은 자세에서 거기까지 돌아간 각도(q). 꼬리 뿌리는 잘린 면이 보이지 않게 엉덩이 속에 묻는다
const WB = {}, WALK_Z = 0.48, gait = { on: false, g: 0, sit: 0, x: 0, z: 0, a: 0 };
for (const n in walkBones) { const b = walkBones[n]; WB[n] = { w: b.getWorldPosition(v3()), q: new Q4().setFromUnitVectors(R[n].d, v3(0, 1, 0).applyQuaternion(b.getWorldQuaternion(new Q4()))) }; }
WB.tail_01.w.add(v3(0, -0.05, 0.16));
const _q = new Q4(), _q2 = new Q4(), _q3 = new Q4(), _a = v3(), _b = v3(), _c = v3(), _d = v3(), _e = v3();
const delta = (n, q) => { bones[n].quaternion.copy(R[n].Pi).multiply(q).multiply(R[n].W); };
const turn = (yaw, up = 0, roll = 0) => _q.setFromAxisAngle(AY, yaw).multiply(_q2.setFromAxisAngle(AX, -up)).multiply(_q3.setFromAxisAngle(AZ, roll));
const pose = (n, yaw, up, roll) => delta(n, turn(yaw, up, roll));
const shift = (n, x, y, z) => { bones[n].position.copy(R[n].p).add(_a.set(x, y, z).applyQuaternion(R[n].Pi)); };
const at = (n, out) => out.setFromMatrixPosition(bones[n].matrixWorld);
const setWorldQ = (n, q) => { bones[n].quaternion.copy(bones[n].parent.getWorldQuaternion(_q3).invert()).multiply(q); bones[n].updateMatrixWorld(true); };
const eyeBasis = {};
for (const [s, k] of [["L", 1], ["R", -1]]) {   // 블렌더의 Z축 회전 = 여기의 Y축 회전, Y축 회전 = -Z축 회전
  eyeBasis[s] = new Q4().setFromAxisAngle(AY, EYE_YAW * k).multiply(new Q4().setFromAxisAngle(AZ, EYE_ROLL * k));
}

const ch = {
  yaw: new Spring(0, 1.5), up: new Spring(0, 1.5), roll: new Spring(0, 1.3, 0.8), push: new Spring(0, 2), nod: new Spring(0, 1.1, 0.9),
  leanX: new Spring(0, 1.1), leanF: new Spring(0, 1.2), stretch: new Spring(0, 1.3), wig: new Spring(0, 3),
  lid: new Spring(1, 5.5, 1), happy: new Spring(0, 2.5), angry: new Spring(0, 2.5), ex: new Spring(0, 14), ey: new Spring(0, 14), cross: new Spring(0, 6),
  earF: new Spring(0, 3, 0.7), earFlat: new Spring(0, 2.6, 0.8), earL: new Spring(0, 5, 0.28), earR: new Spring(0, 5, 0.28),
  jaw: new Spring(0, 5), tongue: new Spring(0, 6), curl: new Spring(0, 6), whisk: new Spring(0, 3, 0.5),
  pupil: new Spring(0.36, 1.8), puff: new Spring(0, 3.5, 0.8), sleep: new Spring(0, 0.45), night: new Spring(0, 0.9),
  tagX: new Spring(0, 2.0, 0.12), tagZ: new Spring(0, 2.4, 0.22), knead: new Spring(0, 1.5),
};

/* 앞다리: 발 위치만 정하면 팔꿈치는 계산으로 굽힌다 */
const arms = {};
for (const [s, k] of [["L", 1], ["R", -1]]) {
  const A = R["arm1_" + s].w, B = R["arm2_" + s].w, C0 = R["paw_" + s].w;
  arms[s] = { k, a: A.distanceTo(B), b: B.distanceTo(C0), r1: B.clone().sub(A).normalize(), r2: C0.clone().sub(B).normalize(), rest: C0.clone(), pos: C0.clone(), to: C0.clone(), tilt: 0, tiltTo: 0, act: null, t: 0, hitDone: false, aim: v3() };
}
function solveArm(s) {
  const m = arms[s], S0 = at("arm1_" + s, _a), dir = _b.copy(m.pos).sub(S0), len = clamp(dir.length(), 0.3, (m.a + m.b) * 0.999);
  dir.normalize();
  const cosA = clamp((m.a * m.a + len * len - m.b * m.b) / (2 * m.a * len), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
  const pole = _c.set(0.35 * m.k, -0.9, -0.75); pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  const u1 = _d.copy(dir).multiplyScalar(cosA).addScaledVector(pole, sinA);
  const E = _e.copy(S0).addScaledVector(u1, m.a), u2 = pole.copy(S0).addScaledVector(dir, len).sub(E).normalize();
  setWorldQ("arm1_" + s, new Q4().setFromUnitVectors(m.r1, u1.normalize()).multiply(R["arm1_" + s].W));
  setWorldQ("arm2_" + s, new Q4().setFromUnitVectors(m.r2, u2).multiply(R["arm2_" + s].W));
  setWorldQ("paw_" + s, new Q4().setFromAxisAngle(AX, -m.tilt).multiply(R["paw_" + s].W));
}

/* 꼬리: 자세별 곡선을 섞고, 점들이 그 곡선을 느슨하게 따라오게 한다 */
const TN = 12, SEG = R.tail_01.w.distanceTo(R.tail_02.w), T0 = R.tail_01.w.clone();
const curve = (pts, from = T0) => {
  const c = new T.CatmullRomCurve3([from.clone(), ...pts.map((p) => v3(...p))], false, "centripetal"), fine = c.getPoints(400), out = [fine[0]];
  let acc = 0; for (let i = 1; i < fine.length && out.length <= TN; i++) { acc += fine[i].distanceTo(fine[i - 1]); while (acc >= SEG * out.length && out.length <= TN) out.push(fine[i]); }
  while (out.length <= TN) { const n = out.length; out.push(out[n - 1].clone().multiplyScalar(2).sub(out[n - 2])); }
  return out;
};
const TAILS = {
  wrap: curve([[0.42, 0.23, -1.18], [0.95, 0.20, -0.98], [1.22, 0.20, -0.35], [1.20, 0.20, 0.35], [0.98, 0.20, 0.86], [0.55, 0.20, 1.10]]),
  up: curve([[0.35, 0.36, -1.22], [0.85, 0.72, -1.28], [1.10, 1.35, -1.20], [1.08, 2.00, -1.12], [0.86, 2.36, -1.05], [0.58, 2.36, -1.0]]),
  side: curve([[0.45, 0.24, -1.20], [1.00, 0.20, -1.10], [1.50, 0.20, -0.72], [1.82, 0.24, -0.15], [1.90, 0.55, 0.22], [1.80, 0.86, 0.36]]),
  walk: curve([[0, 1.36, -1.52], [0.02, 1.72, -1.80], [0.04, 2.30, -1.92], [0.05, 2.85, -1.80], [0.03, 3.16, -1.48], [0, 3.08, -1.16]], WB.tail_01.w),   // 걸을 때는 꼬리를 세우고 끝만 살짝 구부린다
};
const tail = { p: [], v: [], w: { wrap: 1, up: 0, side: 0, walk: 0 }, to: "wrap", amp: 0.05, speed: 1.4, ph: 0, flick: 0 };
for (let i = 0; i <= TN; i++) { tail.p.push(TAILS.wrap[i].clone()); tail.v.push(v3()); }
function stepTail(dt, t) {
  for (const k in tail.w) tail.w[k] = damp(tail.w[k], tail.to === k ? 1 : 0, 2.2, dt);
  tail.ph += dt * tail.speed * 6.283; tail.flick = damp(tail.flick, 0, 4, dt);
  const s = tail.w.wrap + tail.w.up + tail.w.side + tail.w.walk, off = gait.on ? (1 - tail.w.walk / s) * WALK_Z : 0;   // 걷는 동안의 원점은 앉는 자리보다 WALK_Z만큼 앞에 있다
  tail.p[0].copy(at("tail_01", _a));
  for (let i = 1; i <= TN; i++) {
    const g = _b.set(0, 0, 0), u = i / TN; for (const k in tail.w) g.addScaledVector(TAILS[k][i], tail.w[k] / s);
    const wave = Math.sin(tail.ph - u * 4.2) * tail.amp * u * u, tip = sstep(0.55, 1, u);
    g.x += wave * 1.5 + tail.flick * tip * 0.30; g.y += Math.max(0, Math.sin(tail.ph * 0.5 - u * 2)) * tail.amp * 0.8 * tip + Math.abs(tail.flick) * tip * 0.45; g.z += wave * 0.6 - off;
    const k = lerp(130, 34, u), c = lerp(17, 7.5, u);
    tail.v[i].addScaledVector(_c.copy(g).sub(tail.p[i]), k * dt).multiplyScalar(Math.exp(-c * dt)); tail.p[i].addScaledVector(tail.v[i], dt);
    _c.copy(tail.p[i]).sub(tail.p[i - 1]); tail.p[i].copy(tail.p[i - 1]).addScaledVector(_c.normalize(), SEG);
    const r = Math.hypot(tail.p[i].x, tail.p[i].z + off), floor = 0.17 + 0.05 * sstep(0.9, 1.5, r); if (tail.p[i].y < floor) { tail.p[i].y = floor; tail.v[i].y = Math.max(0, tail.v[i].y); }
  }
  const q = new Q4(), prev = v3(0, 0, -1), step = new Q4();
  for (let i = 0; i < TN; i++) {
    const d = _d.copy(tail.p[i + 1]).sub(tail.p[i]).normalize(); q.premultiply(step.setFromUnitVectors(prev, d)); prev.copy(d);
    const n = "tail_" + String(i + 1).padStart(2, "0"); setWorldQ(n, _q2.copy(q).multiply(R[n].W));
  }
}

const HEAD0 = v3(0, 2.27, 0.32), headPos = v3(), mouthPos = v3(), nosePos = v3(), tagPos = v3(), headRest = new T.Matrix4();
headRest.copy(bones.head.matrixWorld).invert(); const tagRest = new T.Matrix4().makeRotationFromQuaternion(R.tag.W).invert();
const headPoint = (p, out) => out.copy(p).applyMatrix4(headRest).applyMatrix4(bones.head.matrixWorld);
let blink = 0, breathPh = 0;

function applyPose(dt, t) {
  if (gait.on) { bareBones(); model.updateMatrixWorld(true); }          // 자세는 제자리에서 계산하고 맨 끝에 걷는 자리로 옮긴다
  const c = ch, sl = c.sleep.x, br = Math.sin(breathPh);
  furU.uBreath.value = (0.020 + 0.016 * sl) * (br * 0.5 + 0.5);
  const wig = Math.sin(t * 26) * c.wig.x, kn = c.knead.x * Math.sin(t * 5.2);
  pose("hips", wig * 0.05, 0, wig * 0.045 + c.leanX.x * 0.25);
  pose("spine", -wig * 0.03 + c.yaw.x * 0.05, -c.leanF.x * 0.45 - sl * 0.05 + br * 0.006, -wig * 0.035 + c.leanX.x * 0.4 + kn * 0.02);
  pose("chest", c.yaw.x * 0.08, -c.leanF.x * 0.55 - sl * 0.07 + br * 0.010, c.leanX.x * 0.35 + kn * 0.03);
  shift("spine", 0, -0.02 * sl, 0);
  const up = c.up.x - c.nod.x, st = c.stretch.x;
  pose("neck", c.yaw.x * 0.34, up * 0.36 + c.leanF.x * 0.45 - sl * 0.26 - st * 0.35, c.roll.x * 0.35 - c.leanX.x * 0.5);
  shift("neck", c.push.x * 0.03, st * 0.05, st * 0.16);
  pose("head", c.yaw.x * 0.55, up * 0.64 + c.leanF.x * 0.55 - sl * 0.30 + st * 0.35 - br * 0.008, c.roll.x * 0.65 + sl * 0.10 - kn * 0.03 - c.leanX.x * 0.45);
  shift("head", c.push.x * 0.05, st * 0.04 - sl * 0.03, st * 0.12);

  // 귀
  for (const [s, k, tw] of [["L", 1, c.earL.x], ["R", -1, c.earR.x]]) {
    const flat = c.earFlat.x + sl * 0.22, f = c.earF.x;
    pose("ear1_" + s, k * (flat * 0.75 - f * 0.16) + tw * 0.55 * k, f * 0.05 + flat * 0.25, -k * (flat * 0.62 - f * 0.05) - tw * 0.30 * k);
    pose("ear2_" + s, k * flat * 0.25 + tw * 0.4 * k, flat * 0.10, -k * flat * 0.20 - tw * 0.35 * k);
    pose("whisk_" + s, -k * c.whisk.x * 0.32, 0, k * (c.whisk.x * 0.10 - sl * 0.12 + Math.sin(t * 2.1 + k) * 0.01));
  }
  // 눈: 눈동자 방향과 눈꺼풀
  const open = clamp(c.lid.x, 0, 1.18) * (1 - blink), hap = clamp(c.happy.x, 0, 1);
  const close = lerp(-13, 21, hap) * Math.PI / 180;
  for (const [s, k] of [["L", 1], ["R", -1]]) {
    const f = _a.set(Math.sin(c.ex.x - k * c.cross.x) * Math.cos(c.ey.x), Math.sin(c.ey.x) - c.cross.x * 0.5, Math.cos(c.ex.x) * Math.cos(c.ey.x)).normalize();
    const f0 = _b.set(0, 0, 1).applyQuaternion(eyeBasis[s]), q = new Q4().setFromUnitVectors(f0, f); delta("eye_" + s, q);
    const ax = _c.set(1, 0, 0).applyQuaternion(eyeBasis[s]), tilt = new Q4().setFromAxisAngle(f0, k * (c.angry.x * 0.20 - hap * 0.05));
    const uU = lerp(close - 0.03, 0.96 + c.ey.x * 0.45 - c.angry.x * 0.18, open), uD = lerp(close + 0.005, -0.80 + c.ey.x * 0.20 + hap * open * 0.35 + c.angry.x * 0.10, open);
    delta("lidU_" + s, new Q4().setFromAxisAngle(ax, -uU).premultiply(tilt)); delta("lidD_" + s, new Q4().setFromAxisAngle(ax, -uD));
    const U = eyeMats[k].uniforms; U.uLids.value.set(uU, uD); U.uPupil.value = c.pupil.x;
    // 눈알 좌표 → 눈꺼풀 좌표
    _q.copy(eyeBasis[s]).invert().multiply(q).multiply(eyeBasis[s]); U.uToLid.value.setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(_q));
  }
  // 입과 혀
  const j = Math.max(0, c.jaw.x), to = clamp(c.tongue.x, 0, 1.2), cu = c.curl.x;
  pose("jaw", 0, -j * 0.66 - to * 0.10, 0); shift("jaw", 0, -j * 0.045, j * 0.075);
  shift("tongue1", 0, to * 0.015, to * 0.13); pose("tongue1", 0, to * -0.10 + cu * 0.25, 0);
  shift("tongue2", 0, 0, to * 0.05); pose("tongue2", 0, -to * 0.35 + cu * 1.1, 0);
  if (c.tagZ.x < -0.04) { c.tagZ.x = -0.04; c.tagZ.v *= -0.35; }      // 가슴에 닿으면 튕긴다
  model.updateMatrixWorld(true);
  for (const s of ["L", "R"]) solveArm(s);
  if (gait.on) strollPose();
  shift("tag", 0, 0, 0.02); setWorldQ("tag", turn(0, c.tagZ.x + 0.05, c.tagX.x).multiply(R.tag.W));     // 이름표는 몸이 기울어도 아래로 매달린다
  stepTail(dt, t);
  if (gait.on) { model.position.set(gait.x, 0, gait.z); model.quaternion.setFromAxisAngle(AY, gait.a); }
  model.updateMatrixWorld(true);
  headPoint(HEAD0, headPos); headPoint(_a.set(0, 1.93, 1.03), mouthPos); headPoint(_a.set(0, 2.12, 1.17), nosePos); tagPos.set(0, -0.35, 0.05).applyMatrix4(tagRest).applyMatrix4(bones.tag.matrixWorld);
}

/* ------------------------------------------------------------ 8. 걸어 들어오기
   네 발로 선 몸은 앉은 몸과 같은 뼈에 묶여 있다. 걸음은 발부터 정한다: 땅에 닿은 발은 그 자리에 멈춰 있고 몸이 그 위를 지나간다.
   방석에 다 오면 자세를 앉은 쪽으로 옮기면서 목걸이 아래를 앉은 몸으로 바꿔 그린다 */
const walkSrc = meshes.FurWalk[0], walkMat = new T.ShaderMaterial({ lights: true, transparent: true, depthWrite: true, defines: { WALK: 1 }, uniforms: { ...furU, tCoat: { value: coatOf(imgWalk, imgWalkMask) } }, vertexShader: furMat.vertexShader, fragmentShader: furMat.fragmentShader });
const walkSkel = (() => {
  const on = walkSrc.skeleton.bones.map((b) => b.name.slice(2)), one = v3(1, 1, 1);
  return new T.Skeleton(on.map((n) => bones[n]), on.map((n) => new T.Matrix4().compose(WB[n].w, WB[n].q.clone().multiply(R[n].W), one).invert()));
})();
walkSrc.bind(walkSkel, walkSrc.bindMatrix);
const walkFur = dress(walkSrc, walkMat, walkSkel), off_ = (a, b) => WB[a].w.clone().sub(WB[b].w);
const trunk = { hips: off_("hips", "spine"), chest: off_("chest", "spine"), neck: off_("neck", "chest"), head: off_("head", "neck"), tail: off_("tail_01", "hips") };
const STRIDE = 1.42, DUTY = 0.62, PACE = 1.45, BRAKE = 1.30, SIT = 1.15;       // 한 걸음 주기의 길이, 발이 땅에 닿아 있는 비율, 1초에 몇 번, 멈추기 시작하는 거리, 앉는 데 걸리는 시간
const legs = [["haunch", 0, 1], ["arm", 0.25, 1], ["haunch", 0.5, -1], ["arm", 0.75, -1]].map(([w, ph, k]) => { // 왼뒤 → 왼앞 → 오른뒤 → 오른앞
  const front = w === "arm", s = k > 0 ? "_L" : "_R", n = (front ? ["arm1", "arm2", "paw"] : ["haunch", "shin", "foot"]).map((b) => b + s), P = n.map((b) => WB[b].w);
  return { n, ph, k, front, root: front ? "chest" : "hips", joint: P[0].clone().sub(WB[front ? "chest" : "hips"].w), a: P[0].distanceTo(P[1]), b: P[1].distanceTo(P[2]), x: Math.abs(P[2].x), z: front ? 0.32 : -0.70, heel: v3(0, P[2].y - 0.03, P[2].z - (front ? 0.32 : -0.70)), step: -1 };
});
const LINE = ["hips", "spine", "chest", "neck", "head", ...legs.flatMap((l) => l.n)], seated = {}, standing = {};
for (const n of [...LINE, "tail_01"]) { seated[n] = { p: v3(), q: new Q4() }; standing[n] = { p: v3(), q: new Q4() }; }

const seatR = (x, z) => Math.hypot(x, z + 0.05), ground = (x, z) => { const r = seatR(x, z); return r < 1.86 ? 0.11 * sstep(0.95, 1.5, r) : -0.47; }, slope = (x, z) => lerp(0.02, -0.47, sstep(1.15, 2.15, seatR(x, z)));
function layPath() { // 화면 밖 오른쪽 뒤에서 나타나 방석 뒤로 돌아 들어온다
  const x0 = clamp(Math.tan(camera.fov * Math.PI / 360) * camera.aspect * (view.dist + 3.4) + 2.1, 3.4, 14.2);
  const c = new T.CatmullRomCurve3([[x0, -3.4], [lerp(2.1, x0, 0.45), -3.75], [1.75, -3.45], [0.42, -2.55], [0.03, -1.25], [0, WALK_Z]].map(([x, z]) => v3(x, 0, z)), false, "centripetal").getPoints(360);
  let d = 0; const P = gait.path = c.map((p, i) => [d += i ? p.distanceTo(c[i - 1]) : 0, p.x, p.z, 0]); gait.len = d; gait.pace = PACE * clamp(d / 11.5, 1, 1.22);                 // 넓은 화면에서는 먼 만큼 조금 빨리 걷는다
  P.forEach((p, i) => { const a = P[Math.max(0, i - 6)], b = P[Math.min(P.length - 1, i + 6)]; p[3] = Math.atan2(b[1] - a[1], b[2] - a[2]) * sstep(gait.len, gait.len - 1.2, p[0]); });
  gait.slow = (gait.len - BRAKE) / STRIDE; gait.end = gait.slow + 2 * BRAKE / STRIDE;
}
function pathAt(d, o = {}) {
  const P = gait.path, n = P.length - 1; if (d <= 0 || d >= gait.len) { const e = P[d <= 0 ? 0 : n], k = d - e[0]; o.a = e[3]; o.x = e[1] + Math.sin(o.a) * k; o.z = e[2] + Math.cos(o.a) * k; return o; }
  let i = Math.min(n - 1, Math.floor(d / gait.len * n)); while (P[i][0] > d) i--; while (P[i + 1][0] < d) i++;
  const a = P[i], b = P[i + 1], t = (d - a[0]) / (b[0] - a[0]); o.x = lerp(a[1], b[1], t); o.z = lerp(a[2], b[2], t); o.a = lerp(a[3], b[3], t); return o;
}
const gone = (g) => (g < gait.slow ? g * STRIDE : gait.len - BRAKE * (1 - Math.min(1, (g - gait.slow) / (gait.end - gait.slow))) ** 2);   // 걸음 수 → 온 거리
function plant(l, n) { // n번째 걸음에서 발이 닿는 자리
  const d = gone(n + l.ph + DUTY / 2), o = pathAt(d + l.z), x = l.k * lerp(0.165, l.x, sstep(gait.len - 0.5, gait.len, d)); o.x += Math.cos(o.a) * x; o.z -= Math.sin(o.a) * x;
  const r = seatR(o.x, o.z); if (r > 1.70 && r < 2.30) { const k = (r < 2.0 ? 1.66 : 2.34) / r; o.x *= k; o.z = (o.z + 0.05) * k - 0.05; }   // 방석 테두리는 밟지 않는다
  o.y = ground(o.x, o.z); return o;
}
function strollPose() {
  const g = gait.g, d = gone(g), root = pathAt(d), ca = Math.cos(root.a), sa = Math.sin(root.a), go = g < gait.slow ? 1 : Math.max(0, 1 - (g - gait.slow) / (gait.end - gait.slow)), w = g * 6.2832;
  const local = (o, y, out) => { const x = o.x - root.x, z = o.z - root.z; return out.set(x * ca - z * sa, y, x * sa + z * ca); };
  gait.x = root.x; gait.z = root.z; gait.a = root.a;
  if (gait.sit > 0) for (const n of [...LINE, "tail_01"]) { const A = seated[n]; bones[n].getWorldPosition(A.p).z -= WALK_Z; bones[n].getWorldQuaternion(A.q); }
  // 몸통: 가슴과 골반이 저마다 길을 따라가고, 걸음에 맞춰 살짝 오르내리고 흔들린다
  const pc = pathAt(d + WB.chest.w.z), ph = pathAt(d + WB.hips.w.z), pm = pathAt(d + WB.spine.w.z), bob = 0.026 * go;
  const dip = 0.075 * go, yc = WB.chest.w.y - dip + slope(pc.x, pc.z) + bob * Math.cos(2 * w + 0.6), yh = WB.hips.w.y - dip + slope(ph.x, ph.z) + bob * Math.cos(2 * w + 2.2), nose = Math.atan2(yc - yh, WB.chest.w.z - WB.hips.w.z) - Math.atan2(WB.chest.w.y - WB.hips.w.y, WB.chest.w.z - WB.hips.w.z);
  const S_ = standing, twist = 0.07 * go * Math.sin(w + 0.4), Qc = new Q4().copy(turn(pathAt(d + 0.2).a - root.a - twist, nose, 0.035 * go * Math.sin(w))), Qh = new Q4().copy(turn(pathAt(d - 0.95).a - root.a + twist, nose, -0.055 * go * Math.sin(w - 0.5)));
  local(pc, yc, S_.chest.p); S_.chest.q.copy(Qc); local(ph, yh, S_.hips.p); S_.hips.q.copy(Qh); local(pm, (yc + yh) / 2 + 0.04, S_.spine.p); S_.spine.q.copy(Qc).slerp(Qh, 0.5);
  const c = ch, up = c.up.x - c.nod.x, Qn = new Q4().copy(turn((pathAt(d + 0.3).a - root.a) * 0.6 + c.yaw.x * 0.35, nose * 0.5 + up * 0.3, c.roll.x * 0.3));
  S_.neck.p.copy(trunk.neck).applyQuaternion(Qc).add(S_.chest.p); S_.neck.q.copy(Qn); S_.head.p.copy(trunk.head).applyQuaternion(Qn).add(S_.neck.p); S_.head.p.y -= bob * 0.6 * Math.cos(2 * w + 0.6); S_.head.q.copy(turn(c.yaw.x, up, c.roll.x));
  S_.tail_01.p.copy(trunk.tail).applyQuaternion(Qh).add(S_.hips.p); S_.tail_01.q.identity();
  // 다리: 닿은 발은 제자리, 든 발은 다음 자리로 낮은 활을 그린다
  gait.reach = 0;
  for (const l of legs) {
    const at_ = g - l.ph, n = Math.floor(at_), f = at_ - n, A = plant(l, n), body = l.front ? Qc : Qh, yawB = (l.front ? pathAt(d + 0.2) : pathAt(d - 0.95)).a - root.a; let tip = 0, y = A.y, a = A.a;
    if (l.step !== n) { if (l.step !== -1 && n > l.step && go > 0.02) footstep(A); l.step = n; }
    if (f < DUTY) tip = (l.front ? 0.34 : 0.62) * sstep(DUTY - 0.20, DUTY, f) * go;
    else {
      const u = (f - DUTY) / (1 - DUTY), B = plant(l, n + 1), k = Math.hypot(B.x - A.x, B.z - A.z), e = u - Math.sin(u * 6.2832) / 6.2832 * 0.75, amp = sstep(0.02, 0.35, k);
      tip = lerp((l.front ? 0.34 : 0.62) * (g < gait.slow ? 1 : go), 0, sstep(0.2, 0.9, u)) + (l.front ? 0.85 : 0.45) * amp * Math.sin(Math.min(1, u * 1.25) * 3.1416) - 0.16 * amp * sstep(0.55, 0.85, u) * sstep(1, 0.88, u);
      y = lerp(A.y, B.y, A.y < B.y ? sstep(0, 0.5, u) : sstep(0.5, 1, u)) + amp * 0.17 * Math.sin(Math.pow(u, 0.85) * 3.1416); A.x = lerp(A.x, B.x, e); A.z = lerp(A.z, B.z, e); a = lerp(A.a, B.a, e);
    }
    const turnQ = new Q4().setFromAxisAngle(AY, a - root.a).multiply(_q2.setFromAxisAngle(AX, tip)), foot = local(A, y + 0.03, v3()), J = v3().copy(l.joint).applyQuaternion(body).add(S_[l.root].p), C = v3().copy(l.heel).applyQuaternion(turnQ).add(foot);
    J.addScaledVector(_a.set(C.x - J.x, 0, C.z - J.z), 0.16);                                                // 어깨뼈가 다리를 따라 조금 미끄러진다
    const v = v3().copy(C).sub(J); let len = v.length(); const max = (l.a + l.b) * 0.99; gait.reach = Math.max(gait.reach, len / (l.a + l.b)); if (len > max) { J.addScaledVector(v, 1 - max / len); v.copy(C).sub(J); len = max; } v.normalize();
    const cos = clamp((l.a * l.a + len * len - l.b * l.b) / (2 * l.a * len), -1, 1), pole = _c.set(l.k * 0.14, 0, l.front ? -1 : 1).applyQuaternion(body); pole.addScaledVector(v, -pole.dot(v)).normalize();
    const E = v3().copy(J).addScaledVector(v, l.a * cos).addScaledVector(pole, l.a * Math.sqrt(1 - cos * cos)), yq = new Q4().setFromAxisAngle(AY, yawB), back = yq.clone().invert();
    const aim = (n_, from, to, out) => out.copy(yq).multiply(_q.setFromUnitVectors(R[n_].d, _d.copy(to).sub(from).normalize().applyQuaternion(back)));
    S_[l.n[0]].p.copy(J); aim(l.n[0], J, E, S_[l.n[0]].q); S_[l.n[1]].p.copy(E); aim(l.n[1], E, C, S_[l.n[1]].q); S_[l.n[2]].p.copy(C); S_[l.n[2]].q.copy(turnQ).multiply(WB[l.n[2]].q);
  }
  for (const n of ["hips", "spine", "chest", "neck"]) S_[n].q.multiply(WB[n].q);
  // 앉은 자세와 섞어 뼈에 적는다. 엉덩이가 먼저 내려가고 가슴이 뒤따라 선다
  const low = sstep(0, 0.82, gait.sit), high = sstep(0.14, 1, gait.sit), bare = R;
  for (const n of [...LINE, "tail_01"]) {
    const W = S_[n], A = seated[n], b = bones[n], k = /^(chest|neck|head|arm|paw)/.test(n) ? high : n === "spine" ? (low + high) / 2 : low; W.q.multiply(bare[n].W); if (k > 0) { W.p.lerp(A.p, k); W.q.slerp(A.q, k); }
    b.parent.updateWorldMatrix(false, false); b.position.copy(b.parent.worldToLocal(W.p)); b.quaternion.copy(b.parent.getWorldQuaternion(_q3).invert()).multiply(W.q); b.updateMatrix(); b.updateWorldMatrix(false, false);
  }
  model.updateMatrixWorld(true);
}
function bareBones() { model.position.set(0, 0, 0); model.quaternion.identity(); for (const n of [...LINE, "tail_01"]) { bones[n].position.copy(R[n].p); bones[n].quaternion.copy(R[n].b0); } }
/** 목걸이 아래를 어느 몸으로 그릴지. 0 = 걷는 몸, 1 = 앉은 몸 */
function bodySwap(k) {
  furU.uFade.value = k; for (const g of [G0, fur.geometry]) g.setDrawRange(0, k > 0 ? Infinity : headCount); walkFur.visible = walkSrc.visible = k < 1;
}
function footstep(p) { gait.steps = (gait.steps || 0) + 1; const near = sstep(9, 1, Math.hypot(p.x, p.z)); sound("step", 0.10 + 0.10 * near, 1); ch.tagX.v += (gait.steps % 2 ? 1 : -1) * 0.9; if (gait.steps % 3 === 0) sound("tag", 0.03 + 0.03 * near, 1.1); }
function comeIn() {
  layPath(); Object.assign(gait, { on: true, g: 0, sit: 0, steps: 0 }); for (const l of legs) l.step = -1; Object.assign(tail.w, { wrap: 0, up: 0, side: 0, walk: 1 }); tail.to = "walk"; tail.p.forEach((q, i) => { q.copy(TAILS.walk[i]); tail.v[i].set(0, 0, 0); });
  model.visible = true; bodySwap(0); seat.value = 0;
}
function settle() { // 다 앉았다. 이제부터는 늘 하던 대로
  if (gait.on) for (const q of tail.p) q.z += WALK_Z; else { Object.assign(tail.w, { wrap: 1, up: 0, side: 0, walk: 0 }); tail.p.forEach((q, i) => q.copy(TAILS.wrap[i])); }
  gait.on = false; bareBones(); model.visible = true; bodySwap(1); furU.uSwell.value = 1; seat.value = 1; tail.to = "wrap";
}

/* ------------------------------------------------------------ 9. 소리: 녹음 파일 없이 계산으로 만든다 */
const audio = { on: true, ctx: null, out: null, purr: null, buf: {} };
function synth(sec, fn) {
  const r = 44100, b = new AudioBuffer({ length: Math.floor(sec * r), sampleRate: r }), d = b.getChannelData(0);
  fn(d, r); let m = 1e-6; for (const x of d) m = Math.max(m, Math.abs(x)); for (let i = 0; i < d.length; i++) d[i] /= m; return b;
}
/** 야옹: 성대 소리(배음)를 입 모양(공명 주파수)으로 걸러 낸다 */
function meow(sec, f0, mouth, breath = 0.03, growl = 0) {
  const key3 = (k, u) => { for (let i = 1; i < k.length; i++) if (u <= k[i][0]) { const a = k[i - 1], b = k[i], t = sstep(a[0], b[0], u); return a.slice(1).map((x, j) => lerp(x, b[j + 1], t)); } return k[k.length - 1].slice(1); };
  return synth(sec, (d, r) => {
    const N = 26, ph = new Float64Array(N + 1); let lp = 0, amps = new Float32Array(N + 1), f = 0, amp = 0;
    for (let i = 0; i < d.length; i++) {
      const u = i / d.length, t = i / r;
      if (i % 64 === 0) {
        f = key3(f0, u)[0] * (1 + 0.012 * Math.sin(t * 38) + 0.006 * Math.sin(t * 91)); const [F1, F2, F3, A] = key3(mouth, u); amp = A;
        for (let k = 1; k <= N; k++) { const h = f * k, q = (F, B) => 1 / (1 + ((h - F) / B) ** 2); amps[k] = h > r * 0.45 ? 0 : (q(F1, 170) + 0.75 * q(F2, 260) + 0.4 * q(F3, 420) + 0.02) / Math.pow(k, 0.55); }
      }
      let s = 0; for (let k = 1; k <= N; k++) { ph[k] += f * k / r; s += Math.sin(ph[k] * 6.2832) * amps[k]; }
      const g = growl ? 1 - growl * (0.5 + 0.5 * Math.sin(t * 6.283 * 28)) : 1; lp += ((Math.random() * 2 - 1) - lp) * 0.35;
      d[i] = (s * g + lp * breath * 6) * amp;
    }
  });
}
/** 소리 다듬기: hp보다 낮은 웅웅거림과 lp보다 높은 쉭쉭거림을 깎는다 */
function trim(d, r, hp, lp) {
  for (const [f, low] of [[hp, 0], [hp, 0], [lp, 1]]) {
    const w = 6.2832 * f / r, c = Math.cos(w), a = Math.sin(w) * 0.7071, n = 1 + a, b = (low ? 1 - c : 1 + c) / 2 / n, m = low ? 2 * b : -2 * b, p = -2 * c / n, q = (1 - a) / n; let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < d.length; i++) { const x = d[i], y = b * x + m * x1 + b * x2 - p * y1 - q * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; d[i] = y; }
  }
}
/** 골골송: 1초에 25번쯤 떨리는 부드러운 숨소리. 내쉴 때 조금 크고 들이쉴 때 작다 */
const purrBuf = () => synth(5.2, (d, r) => {
  let t0 = 0, next = 0, loud = 1, a = 0, b = 0;
  for (let i = 0; i < d.length; i++) {
    const s = i / r, c = s % 2.6, out = c < 1.45; if (s >= next) { t0 = next; next += 1 / ((out ? 26 : 23.5) * rand(0.97, 1.03)); loud = (out ? 1 : 0.6) * rand(0.85, 1); }
    const x = s - t0, br = sstep(0, 0.28, c) * sstep(1.45, 1.12, c) + sstep(1.5, 1.75, c) * sstep(2.6, 2.3, c); a += ((Math.random() * 2 - 1) - a) * 0.10; b += (a - b) * 0.16;
    d[i] = b * (0.10 + loud * sstep(0, 0.007, x) * Math.exp(-x * 48)) * (0.05 + 0.95 * br);
  }
  trim(d, r, 150, 1500);
});
/** 새근새근 자는 숨: 떨림 없이 바람 소리만 */
const breathBuf = (sec, peak, hp, lp) => synth(sec, (d, r) => { let a = 0; for (let i = 0; i < d.length; i++) { const u = i / d.length; a += ((Math.random() * 2 - 1) - a) * 0.12; d[i] = a * (sstep(0, peak, u) * sstep(1, peak, u)) ** 1.5; } trim(d, r, hp, lp); });
const M = [[0, 480, 2300, 3400, 0], [0.10, 480, 2300, 3400, 0.45], [0.38, 1050, 1900, 3300, 1], [0.70, 900, 1450, 3100, 0.7], [1, 480, 950, 2900, 0]];
const RECIPE = {
  meow: () => meow(0.78, [[0, 520], [0.32, 760], [0.65, 640], [1, 430]], M), mew: () => meow(0.36, [[0, 760], [0.4, 960], [1, 720]], M, 0.02),
  trill: () => meow(0.40, [[0, 330], [0.55, 470], [1, 690]], [[0, 420, 1500, 2900, 0], [0.12, 420, 1500, 2900, 0.8], [0.8, 520, 1700, 3000, 0.9], [1, 480, 1900, 3000, 0]], 0.02, 0.9),
  grump: () => meow(0.62, [[0, 430], [0.25, 560], [1, 300]], [[0, 600, 1500, 2900, 0], [0.12, 900, 1600, 3000, 1], [0.7, 800, 1300, 2900, 0.8], [1, 500, 1000, 2800, 0]], 0.06, 0.45),
  yawn: () => meow(1.25, [[0, 520], [0.30, 640], [0.75, 380], [1, 260]], [[0, 500, 1800, 3000, 0], [0.3, 1000, 1700, 3000, 0.55], [0.7, 850, 1300, 2900, 0.45], [1, 500, 1000, 2700, 0]], 0.14),
  tag: () => synth(0.8, (d, r) => { const P = [[2637, 1, 9], [3951, 0.6, 13], [5274, 0.35, 17], [7040, 0.18, 24]]; for (let i = 0; i < d.length; i++) { const t = i / r; let s = 0; for (const h of [0, 0.09]) if (t > h) for (const [f, a, k] of P) s += Math.sin(6.283 * f * (t - h)) * a * Math.exp(-(t - h) * k) * (h ? 0.5 : 1); d[i] = s; } }),
  lick: () => synth(0.13, (d, r) => { let a = 0, b = 0; for (let i = 0; i < d.length; i++) { const u = i / d.length, n = Math.random() * 2 - 1; a += (n - a) * lerp(0.10, 0.42, u); b += (a - b) * 0.05; d[i] = (a - b) * Math.sin(u * 3.14) ** 2 * (1 + 0.8 * Math.sin(i / r * 6.283 * 95)); } }),
  step: () => synth(0.09, (d, r) => { let a = 0, b = 0; for (let i = 0; i < d.length; i++) { const u = i / d.length, n = Math.random() * 2 - 1; a += (n - a) * 0.13; b += (a - b) * 0.03; d[i] = (a - b) * sstep(0, 0.12, u) * (1 - u) ** 3; } }),
  swish: () => synth(0.26, (d, r) => { let a = 0, b = 0; for (let i = 0; i < d.length; i++) { const u = i / d.length, n = Math.random() * 2 - 1; a += (n - a) * 0.28; b += (a - b) * 0.12; d[i] = (a - b) * Math.sin(u * 3.1416) ** 1.4 * (1 + 0.35 * Math.sin(i / r * 6.283 * 44)); } }),
  hiss: () => synth(0.80, (d, r) => { let a = 0, b = 0; for (let i = 0; i < d.length; i++) { const u = i / d.length, n = Math.random() * 2 - 1; a += (n - a) * 0.62; b += (a - b) * 0.24; d[i] = (a - b) * sstep(0, 0.10, u) * (1 - u) ** 0.9 * (1 + 0.25 * Math.sin(i / r * 6.283 * 31)); } }),
  tap: () => synth(0.16, (d, r) => { let a = 0; for (let i = 0; i < d.length; i++) { const t = i / r; a += ((Math.random() * 2 - 1) - a) * 0.2; d[i] = Math.sin(6.283 * (150 * t - 260 * t * t)) * Math.exp(-t * 34) + a * Math.exp(-t * 60); } }),
  sniff: () => synth(0.22, (d) => { let a = 0, b = 0; for (let i = 0; i < d.length; i++) { const u = i / d.length, n = Math.random() * 2 - 1; a += (n - a) * 0.5; b += (a - b) * 0.12; d[i] = (a - b) * Math.exp(-u * 7) * sstep(0, 0.04, u); } }),
  pop: () => synth(0.12, (d, r) => { let p = 0; for (let i = 0; i < d.length; i++) { const u = i / d.length; p += lerp(520, 980, u) / r; d[i] = Math.sin(p * 6.283) * Math.sin(u * 3.14); } }),
  purr: purrBuf, inhale: () => breathBuf(1.6, 0.55, 320, 1900), exhale: () => breathBuf(2.0, 0.30, 240, 1200),
};
const bufOf = (name) => audio.buf[name] || (audio.buf[name] = RECIPE[name]());
const prepare = (names = Object.keys(RECIPE)) => { if (names.length && window.AudioBuffer) { bufOf(names[0]); setTimeout(prepare, 90, names.slice(1)); } }; // 첫 클릭에 멈칫하지 않게 미리 하나씩
function startAudio() {
  audio.asked = performance.now(); if (audio.ctx) { if (audio.ctx.state !== "running") audio.ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  const c = audio.ctx = new AC(); audio.out = c.createGain(); audio.out.gain.value = audio.on ? 0.9 : 0;
  const low = c.createBiquadFilter(), lim = c.createDynamicsCompressor(); low.type = "highpass"; low.frequency.value = 110; audio.out.connect(low); low.connect(lim); lim.connect(c.destination);   // 어떤 소리든 110Hz 아래의 울림은 뺀다
  const s = c.createBufferSource(); s.buffer = bufOf("purr"); s.loop = true; audio.purr = c.createGain(); audio.purr.gain.value = 0; s.connect(audio.purr); audio.purr.connect(audio.out); s.start();
}
function sound(name, vol = 0.5, rate = 1) {
  if (!audio.ctx || !audio.on || (audio.ctx.state !== "running" && performance.now() - audio.asked > 300)) return; // 멈춰 있을 때 쌓아 두면 한꺼번에 울린다
  const s = audio.ctx.createBufferSource(), g = audio.ctx.createGain(); s.buffer = bufOf(name); s.playbackRate.value = rate * rand(0.94, 1.06); g.gain.value = vol; s.connect(g); g.connect(audio.out); s.start();
}

/* ------------------------------------------------------------ 10. 손이 닿은 곳 찾기 + 털 눕히기 */
const pos0 = G0.attributes.position.array, nor0 = G0.attributes.normal.array, flow0 = G0.attributes._flow.array, sidx = G0.attributes.skinIndex.array, swgt = G0.attributes.skinWeight.array, NV = G0.attributes.position.count;
const zoneOf = (i) => {
  let w = 0, b = 0; for (let k = 0; k < 4; k++) if (swgt[i * 4 + k] > w) { w = swgt[i * 4 + k]; b = sidx[i * 4 + k]; }
  const n = skel.bones[b].name, x = Math.abs(pos0[i * 3]), y = pos0[i * 3 + 1] - 2.27, z = pos0[i * 3 + 2] - 0.32;
  if (n.startsWith("tail")) return "tail"; if (n.startsWith("ear")) return "ear"; if (n.startsWith("paw") || n.startsWith("arm2")) return "paw"; if (n.startsWith("foot") || n.startsWith("haunch")) return "leg";
  if (n === "jaw") return "chin"; if (n.startsWith("lid")) return "face";
  if (n === "head") return y < -0.30 ? "chin" : y > 0.30 ? "crown" : x > 0.52 || z < 0 ? "cheek" : "face";
  return pos0[i * 3 + 2] > 0.12 ? (pos0[i * 3 + 1] > 1.35 ? "chest" : "belly") : "back";
};
const pickIds = []; for (let i = 0; i < NV; i += 4) pickIds.push(i);
const pickZone = pickIds.map(zoneOf), pickW = new Float32Array(pickIds.length * 3), ray = new T.Raycaster(), ndc = new T.Vector2();
function pick(x, y) {
  ray.setFromCamera(ndc.set(x, y), camera); const o = ray.ray.origin, d = ray.ray.direction, B = skel.boneMatrices; let best = 1e9, bi = -1; pick.near = 9;
  for (let n = 0; n < pickIds.length; n++) {
    const i = pickIds[n], px = pos0[i * 3], py = pos0[i * 3 + 1], pz = pos0[i * 3 + 2]; let wx = 0, wy = 0, wz = 0;
    for (let k = 0; k < 4; k++) { const w = swgt[i * 4 + k]; if (w === 0) continue; const m = sidx[i * 4 + k] * 16; wx += w * (B[m] * px + B[m + 4] * py + B[m + 8] * pz + B[m + 12]); wy += w * (B[m + 1] * px + B[m + 5] * py + B[m + 9] * pz + B[m + 13]); wz += w * (B[m + 2] * px + B[m + 6] * py + B[m + 10] * pz + B[m + 14]); }
    pickW[n * 3] = wx; pickW[n * 3 + 1] = wy; pickW[n * 3 + 2] = wz;
    const ax = wx - o.x, ay = wy - o.y, az = wz - o.z, t = ax * d.x + ay * d.y + az * d.z, r2 = ax * ax + ay * ay + az * az - t * t;
    if (r2 < pick.near) pick.near = r2;                                       // 고양이에서 얼마나 벗어났나(거리의 제곱)
    if (r2 < 0.0144 && t + r2 * 14 < best) { best = t + r2 * 14; bi = n; }
  }
  if (bi < 0) return null;
  const h = { zone: pickZone[bi], i: pickIds[bi], w: v3(pickW[bi * 3], pickW[bi * 3 + 1], pickW[bi * 3 + 2]), b: v3(), n: v3(), f: v3() }; let sw = 0, nx = 0, ny = 0, nz = 0; // b 처음 자세에서의 자리, n 겉면 방향, f 털의 결
  for (let n = 0; n < pickIds.length; n++) {   // 주변 점들의 평균으로 위치를 매끈하게
    const ax = pickW[n * 3] - o.x, ay = pickW[n * 3 + 1] - o.y, az = pickW[n * 3 + 2] - o.z, t = ax * d.x + ay * d.y + az * d.z; if (t > best + 0.12 || t < best - 0.25) continue;
    const r2 = ax * ax + ay * ay + az * az - t * t; if (r2 > 0.03) continue; const w = Math.exp(-r2 * 160), i = pickIds[n]; h.b.x += w * pos0[i * 3]; h.b.y += w * pos0[i * 3 + 1]; h.b.z += w * pos0[i * 3 + 2]; sw += w;
    nx += w * nor0[i * 3]; ny += w * nor0[i * 3 + 1]; nz += w * nor0[i * 3 + 2]; h.f.x += w * flow0[i * 3]; h.f.y += w * flow0[i * 3 + 1]; h.f.z += w * flow0[i * 3 + 2];
  }
  for (let k = 0; k < 4; k++) { const w = swgt[h.i * 4 + k], m = sidx[h.i * 4 + k] * 16; if (w) { h.n.x += w * (B[m] * nx + B[m + 4] * ny + B[m + 8] * nz); h.n.y += w * (B[m + 1] * nx + B[m + 5] * ny + B[m + 9] * nz); h.n.z += w * (B[m + 2] * nx + B[m + 6] * ny + B[m + 10] * nz); } }
  h.n.normalize(); h.f.normalize(); h.b.multiplyScalar(1 / Math.max(sw, 1e-6)); return h;
}
const cb = comb.array, cv = new Float32Array(NV * 3); let combLive = 0;
function stroke(p, d, power) {
  const R2 = 0.40 * 0.40, l = d.length(); if (l < 1e-5) return; const k = Math.min(1, l * 5) * power, ux = d.x / l, uy = d.y / l, uz = d.z / l; combLive = 5;
  for (let i = 0; i < NV; i++) {
    const x = pos0[i * 3] - p.x, y = pos0[i * 3 + 1] - p.y, z = pos0[i * 3 + 2] - p.z, r = x * x + y * y + z * z; if (r > R2) continue;
    const f = (1 - r / R2) ** 2 * k, o = i * 4; cb[o] += (ux * 1.9 - cb[o]) * f; cb[o + 1] += (uy * 1.9 - cb[o + 1]) * f; cb[o + 2] += (uz * 1.9 - cb[o + 2]) * f; cb[o + 3] += (1 - cb[o + 3]) * f; cv[i * 3] = cv[i * 3 + 1] = cv[i * 3 + 2] = 0;
  }
}
function stepComb(dt) {
  if (combLive <= 0) return; combLive -= dt; const k = 9 * dt, c = Math.exp(-3.4 * dt), pr = Math.exp(-1.5 * dt), end = combLive <= 0;
  for (let i = 0; i < NV; i++) {
    const o = i * 4, q = i * 3; if (end) { cb[o] = cb[o + 1] = cb[o + 2] = cb[o + 3] = 0; continue; } if (cb[o + 3] < 0.002) continue;
    for (let a = 0; a < 3; a++) { cv[q + a] = (cv[q + a] - cb[o + a] * k) * c; cb[o + a] += cv[q + a] * dt; } cb[o + 3] *= pr;
  }
  comb.needsUpdate = true;
}

/** 빗이 닿은 둘레의 털을 고른다(k > 0). 결을 거스르면 도로 헝클어진다(k < 0). sleek은 앞에서 보이는 털이 얼마나 단정한지 */
const gr = groom.array, facing = new Uint8Array(NV); let faceN = 0, faceSum = 0; for (let i = 0; i < NV; i++) if (nor0[i * 3 + 2] > 0 && G0.attributes._furlen.array[i] > 0.02) { facing[i] = 1; faceN++; }
const sleek = () => faceSum / faceN;
function groomBy(p, k) {
  const R2 = 0.50 * 0.50;
  for (let i = 0; i < NV; i++) {
    const x = pos0[i * 3] - p.x, y = pos0[i * 3 + 1] - p.y, z = pos0[i * 3 + 2] - p.z, r = x * x + y * y + z * z; if (r > R2) continue;
    const f = Math.min(1, (1 - r / R2) ** 2 * Math.abs(k)), v = k > 0 ? (1 - gr[i]) * f : -gr[i] * f; gr[i] += v; if (facing[i]) faceSum += v;
  }
  groom.needsUpdate = true;
}

function groomAll(k) { faceSum = 0; for (let i = 0; i < NV; i++) { gr[i] += (1 - gr[i]) * k; if (facing[i]) faceSum += gr[i]; } groom.needsUpdate = true; }   // 거의 다 빗었으면 남은 데까지 반짝임과 함께 마무리한다

/* ------------------------------------------------------------ 11. 하트와 Zzz */
const floaters = [];
{
  const h = new T.Shape(); h.moveTo(0, -0.9); h.bezierCurveTo(-1.5, 0.1, -1.0, 1.15, -0.35, 1.0); h.bezierCurveTo(-0.1, 0.94, 0, 0.7, 0, 0.55); h.bezierCurveTo(0, 0.7, 0.1, 0.94, 0.35, 1.0); h.bezierCurveTo(1.0, 1.15, 1.5, 0.1, 0, -0.9);
  const z = new T.Shape([[-0.6, 0.7], [0.6, 0.7], [0.6, 0.42], [-0.16, -0.42], [0.6, -0.42], [0.6, -0.7], [-0.6, -0.7], [-0.6, -0.42], [0.16, 0.42], [-0.6, 0.42]].map((p) => new T.Vector2(...p)));
  const o = { depth: 0.22, bevelEnabled: true, bevelSize: 0.13, bevelThickness: 0.16, bevelSegments: 5, curveSegments: 16 }, geo = { heart: new T.ExtrudeGeometry(h, o), z: new T.ExtrudeGeometry(z, { ...o, bevelSize: 0.05, bevelThickness: 0.06 }) };
  const mat = { heart: phys({ color: "#e23b3b", roughness: 0.3, clearcoat: 0.5, emissive: "#a01818", emissiveIntensity: 0.35 }), z: phys({ color: "#ffffff", roughness: 0.5, emissive: "#9fc4d8", emissiveIntensity: 0.4 }) };
  for (const k of ["heart", "z"]) { geo[k].center(); for (let i = 0; i < (k === "z" ? 5 : 14); i++) { const m = new T.Mesh(geo[k], mat[k]); m.visible = false; scene.add(m); floaters.push({ k, m, t: 9, life: 1 }); } }
}
function float(k, p, size = 0.09) {
  const f = floaters.find((o) => o.k === k && o.t >= o.life); if (!f) return;
  f.t = 0; f.life = k === "z" ? 3.2 : rand(1.5, 2.1); f.size = size; f.p = p.clone(); f.v = v3(k === "z" ? 0.16 : rand(-0.22, 0.22), k === "z" ? 0.30 : rand(0.55, 0.8), 0.05); f.s = rand(6.28); f.m.visible = true;
}
function stepFloaters(dt) {
  for (const f of floaters) { if (f.t >= f.life) { f.m.visible = false; continue; } f.t += dt; const u = f.t / f.life; f.p.addScaledVector(f.v, dt); f.v.y *= Math.exp(-0.35 * dt); f.m.position.copy(f.p); f.m.position.x += Math.sin(f.t * 3.2 + f.s) * 0.06; f.m.quaternion.copy(camera.quaternion); f.m.rotateZ(Math.sin(f.t * 2.6 + f.s) * 0.22); f.m.rotateY(Math.sin(f.t * 2 + f.s) * 0.4); f.m.scale.setScalar(f.size * sstep(0, 0.12, u) * sstep(1, 0.72, u) * (f.k === "z" ? 0.6 + u * 0.8 : 1) + 1e-4); }
}

/* ------------------------------------------------------------ 12. 장난감 */
const toys = { feather: new T.Group(), churu: new T.Group(), brush }; scene.add(toys.feather, toys.churu); toys.feather.visible = toys.churu.visible = false;
const wand = { tip: v3(1, 3, 1.6), pts: [], old: [], N: 11, L: 1.15, end: v3(), vel: v3(), q: new Q4() };
{
  const vane = (len, wid, bend) => { // 깃털 한 장: 가운데가 볼록하고 끝이 갈라진 잎 모양
    const g = new T.BufferGeometry(), P = [], I = [], n = 18; for (let i = 0; i <= n; i++) { const u = i / n, w = wid * Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.94 + 0.03)), 0.7) * (i % 3 === 1 ? 0.80 : 1), y = -u * len, z = bend * u * u; P.push(-w, y - w * 0.5, z - w * 0.35, 0, y, z + 0.01, w, y - w * 0.5, z - w * 0.35); if (i) { const b = i * 3; I.push(b - 3, b, b - 2, b - 2, b, b + 1, b - 2, b + 1, b - 1, b - 1, b + 1, b + 2); } }
    g.setAttribute("position", new T.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); return g; };
  const colors = ["#d8382f", "#f2b63a", "#2c8f86", "#fbf3e2", "#d8382f", "#f2b63a"]; wand.head = new T.Group();
  colors.forEach((c, i) => { const m = new T.Mesh(vane(0.66 - (i % 3) * 0.09, 0.090, 0.16), phys({ color: c, roughness: 0.75, side: T.DoubleSide, sheen: 0.6 })); m.rotation.set(0.60, i / colors.length * 6.283, 0, "YXZ"); m.castShadow = true; wand.head.add(m); });
  const bead = new T.Mesh(new T.SphereGeometry(0.055, 20, 14), goldMat); wand.head.add(bead); toys.feather.add(wand.head);
  wand.rod = new T.Mesh(new T.CylinderGeometry(0.018, 0.032, 1, 10), phys({ color: "#b98046", roughness: 0.55 })); wand.rod.geometry.translate(0, -0.5, 0); toys.feather.add(wand.rod);
  wand.line = new T.Line(new T.BufferGeometry().setAttribute("position", new T.BufferAttribute(new Float32Array(wand.N * 3), 3)), new T.LineBasicMaterial({ color: "#fdf7ea" })); wand.line.frustumCulled = false; toys.feather.add(wand.line);
  for (let i = 0; i < wand.N; i++) { wand.pts.push(v3(1, 3 - i * 0.115, 1.6)); wand.old.push(wand.pts[i].clone()); }
}
const churu = { tip: v3(1, 2, 1.4), left: 1, cool: 0, lick: 0, on: 0 };
{
  const s = new T.Shape(); s.moveTo(-0.045, 0); s.lineTo(0.045, 0); s.lineTo(0.105, -0.17); s.lineTo(0.115, -1.25); s.lineTo(-0.115, -1.25); s.lineTo(-0.105, -0.17); s.lineTo(-0.045, 0);
  const c = document.createElement("canvas"); c.width = 128; c.height = 640; const g = c.getContext("2d"); g.fillStyle = "#fff7e6"; g.fillRect(0, 0, 128, 640); g.fillStyle = "#e4574a"; g.fillRect(0, 0, 128, 150); g.fillRect(0, 590, 128, 50); g.fillStyle = "#e4574a"; g.font = "700 86px Jua, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"; g.textAlign = "center"; g.fillText("츄", 64, 270); g.fillText("르", 64, 365);
  g.fillStyle = "#f2a24a"; g.beginPath(); g.ellipse(58, 470, 34, 20, 0, 0, 7); g.fill(); g.beginPath(); g.moveTo(84, 470); g.lineTo(112, 450); g.lineTo(112, 490); g.fill(); g.fillStyle = "#4a2620"; g.beginPath(); g.arc(40, 465, 4, 0, 7); g.fill();
  const tx = new T.CanvasTexture(c); tx.colorSpace = T.SRGBColorSpace; const geo = new T.ExtrudeGeometry(s, { depth: 0.035, bevelEnabled: true, bevelSize: 0.018, bevelThickness: 0.022, bevelSegments: 3 }), uv = geo.attributes.uv, p = geo.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 0.27 + 0.5, 1 + p.getY(i) / 1.28);
  const pack = new T.Mesh(geo, phys({ map: tx, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 })); pack.position.z = -0.018; pack.castShadow = true;
  churu.blob = new T.Mesh(new T.SphereGeometry(0.062, 20, 16), phys({ color: "#f3c08e", roughness: 0.28, clearcoat: 0.8 })); churu.blob.position.y = 0.035; churu.body = new T.Group(); churu.body.add(pack, churu.blob); toys.churu.add(churu.body);
}
function stepWand(dt, target) {
  wand.tip.lerp(target, 1 - Math.exp(-16 * dt)); const P = wand.pts, O = wand.old, seg = wand.L / (wand.N - 1); P[0].copy(wand.tip);
  for (let i = 1; i < wand.N; i++) { const last = i === wand.N - 1, vx = (P[i].x - O[i].x) * (last ? 0.985 : 0.97), vy = (P[i].y - O[i].y) * (last ? 0.985 : 0.97), vz = (P[i].z - O[i].z) * 0.96; O[i].copy(P[i]); P[i].x += vx + (last ? Math.sin(S.t * 3.1) * 0.0004 : 0); P[i].y += vy - 7.5 * dt * dt; P[i].z += vz + (1.55 - P[i].z) * 0.012; }
  for (let k = 0; k < 10; k++) for (let i = 1; i < wand.N; i++) { const d = _a.copy(P[i]).sub(P[i - 1]), l = d.length() || 1e-5, e = (l - seg) / l; if (i === 1) P[i].addScaledVector(d, -e); else { P[i - 1].addScaledVector(d, e * 0.5); P[i].addScaledVector(d, -e * 0.5); } }
  const e = P[wand.N - 1]; if (e.y < 0.45) e.y = 0.45; wand.vel.copy(e).sub(wand.end).multiplyScalar(1 / dt); wand.end.copy(e);
  const dir = _b.copy(P[wand.N - 1]).sub(P[wand.N - 3]).normalize(); wand.q.slerp(_q.setFromUnitVectors(_c.set(0, -1, 0), dir), 1 - Math.exp(-9 * dt));
}
function drawWand() {
  const a = wand.line.geometry.attributes.position; wand.pts.forEach((p, i) => a.setXYZ(i, p.x, p.y, p.z)); a.needsUpdate = true; wand.head.position.copy(wand.end); wand.head.quaternion.copy(wand.q); wand.head.rotateY(Math.sin(S.t * 1.7) * 0.6);
  const flare = clamp(wand.vel.length() * 0.05, 0, 0.35); wand.head.children.forEach((m, i) => { if (i < 6) m.rotation.x = 0.60 - flare + Math.sin(S.t * 9 + i) * 0.04; });
  const base = _a.set(2.6, 0.2, 5.2).applyQuaternion(_q.setFromAxisAngle(AY, view.yaw.x)), d = _b.copy(wand.tip).sub(base), l = d.length(); wand.rod.position.copy(wand.tip); wand.rod.scale.y = l; wand.rod.quaternion.setFromUnitVectors(AY, d.normalize());
}

/* 빗: 겉면을 따라 눕고, 누르면 털에 닿는다. 냥펀치를 맞으면 튕겨 나갔다가 돌아온다 */
const comb3 = { n: v3(0, 0.2, 1).normalize(), p: v3(1.6, 1.7, 1.8), press: new Spring(0, 5), off: v3(), vel: v3(), spin: new Spring(0, 1.5, 0.3) };
function stepBrush(dt) {
  const b = comb3, h = ptr.drag ? null : ptr.hit, y = view.yaw.x, n = _c.set(Math.sin(y) + 0.18 * Math.cos(y), 0.25, Math.cos(y) - 0.18 * Math.sin(y)).normalize();
  if (h) { _a.copy(h.w); n.lerp(h.n, 0.60).normalize(); } else if (ptr.in) onPlane(1.75, _a); else _a.set(1.55, 1.75 + Math.sin(S.t * 1.8) * 0.04, 1.7);   // 옆이나 뒤쪽 털을 빗을 때도 빗이 머리 뒤로 숨지 않게
  b.press.t = h && ptr.down ? 1 : 0; b.press.step(dt); b.spin.step(dt); b.n.lerp(n, 1 - Math.exp(-11 * dt)).normalize(); b.p.lerp(_a, 1 - Math.exp(-26 * dt));
  b.vel.addScaledVector(b.off, -42 * dt).multiplyScalar(Math.exp(-5.5 * dt)); b.off.addScaledVector(b.vel, dt);
  const hand = _d.set(Math.cos(y) * 0.72, -0.70, -Math.sin(y) * 0.72); hand.addScaledVector(b.n, 0.12 - hand.dot(b.n)).normalize();      // 손잡이는 늘 화면 오른쪽 아래로
  const side = _e.crossVectors(b.n, hand).normalize(), up = _b.crossVectors(hand, side); brush.quaternion.setFromRotationMatrix(_m.makeBasis(side, up, hand)); brush.rotateY(b.spin.x);
  brush.position.copy(b.p).addScaledVector(b.n, lerp(0.40, 0.17, b.press.x)).add(b.off);
}
const _m = new T.Matrix4(), HEADY = ["crown", "cheek", "chin", "face", "ear"], COMBED = { crown: 0.9, cheek: 1, chin: 1, face: 0.35, ear: -0.3, back: 1.25, chest: 0.95, leg: 0.5, belly: -0.4, paw: -0.5, tail: -0.7 };
/** 빗이 d만큼 지나갔다. 키위가 좋아하는 정도를 돌려준다 */
function brushBy(h, d, l) {
  const good = HEADY.includes(h.zone) || d.dot(h.f) > -0.3 * l, was = gr[h.i]; stroke(h.b, d, good ? 0.7 : 1); groomBy(h.b, good ? l * 2.4 : l * -1.1);
  S.swish -= l; if (S.swish < 0) { S.swish = rand(0.45, 0.75); sound("swish", rand(0.06, 0.09), good ? 1 : 1.2); }
  if (!good) { S.against = S.t; return -0.6; }
  S.tangle -= l * (1 - 0.85 * was); if (S.tangle < 0 && !acting("startle") && !acting("hiss")) snag();                     // 이미 빗은 털에는 엉킨 데가 거의 없다
  if (S.neat < 2 && sleek() > [0.32, 0.66][S.neat]) {
    S.neat++; S.sayT = 0; if (S.neat === 1) tell("털이 차분해지고 있어요", 2); else { tell("반질반질해졌어요!", 3.2); S.gleam = 0; act("kiss", 2); sound("trill", 0.28); for (const x of [-0.5, 0.1, 0.6]) float("heart", _a.copy(headPos).add(_b.set(x, 0.65, 0.2)), 0.11); }
  }
  return COMBED[h.zone] || 0;
}
function snag() { // 엉킨 털이 걸렸다. 대개는 놀라고, 가끔은 화를 낸다
  const c = ch; S.tangle = rand(4, 9); S.pet = S.petTime = 0; S.sayT = 0; ptr.prev = null;
  if (rand() < 0.65) { act("startle", 1.2); sound("mew", 0.30, 1.22); c.puff.v += 9; tail.flick = 1.4; c.earL.v += 14; c.earR.v -= 14; tell("엉킨 털이 걸려서 깜짝 놀랐어요", 2.4); }
  else { act("hiss", 1.6); sound("hiss", 0.20); c.puff.v += 14; S.annoyed = Math.max(S.annoyed, 0.45); tell("하악! 엉킨 털은 살살 풀어 주세요", 2.6); }
}

/* ------------------------------------------------------------ 13. 고양이의 마음 */
const S = { t: 0, stage: "door", tool: "hand", night: false, pet: 0, zone: "", petTime: 0, annoyed: 0, excite: 0, sleepy: 0, asleep: false, act: null, look: v3(0, 2.2, 9), lookT: 2, wander: v3(0, 2.2, 9), nextBlink: 1.5, blinkT: -1, blinkLen: 0.17, nextTwitch: 3, nextAct: 9, still: 0, swat: 0, heart: 0, z: 0, purr: 0, saccade: 0, eyeX: 0, eyeY: 0, hits: 0, hitT: -9, said: "", sayT: 0, tangle: rand(3, 6), swish: 0, neat: 0, gleam: 9, against: -9 };
const ptr = { x: 0, y: 0, in: false, down: false, hit: null, prev: null, moved: 9, drag: null, px: 0, py: 0, sx: 0, sy: 0, t0: 0, touch: false, hold: "" };
const view = { yaw: new Spring(0, 1.6), pitch: new Spring(0.10, 1.6), zoom: new Spring(1, 2), dist: 11 };
const LIKES = { crown: 1, cheek: 1.15, chin: 1.4, ear: 0.8, face: 0.7, back: 0.9, chest: 0.7, paw: -0.3, belly: -1, tail: -1, leg: -0.45 };
const act = (name, dur, data) => { S.act = { name, t: 0, dur, ...data }; };
const acting = (n) => S.act && S.act.name === n;

function tell(text, hold = 0) {          // 화면 아래 한 줄. 너무 자주 바뀌지 않게
  if (text === S.said || S.sayT > 0) return; S.said = text; S.sayT = hold || 0.7; say.style.opacity = 0; setTimeout(() => { say.textContent = text; say.style.opacity = 1; }, 180);
}
const HINT = { hand: "문지르듯 쓰다듬어 보세요", brush: "꾹 누른 채 위에서 아래로 빗어 보세요", feather: "깃털을 흔들면 앞발이 나가요", churu: "츄르를 입 앞에 대 보세요" };

function wake(big) {
  if (!S.asleep) { S.sleepy = Math.max(0, S.sleepy - (big ? 1 : 0.02)); return; }
  if (!big) return;                       // 스치기만 해서는 안 깬다
  S.asleep = false; S.sleepy = 0.15; act("wake", 1.5); sound("trill", 0.35, 1.05); ch.earL.v += 14; ch.earR.v -= 11;
}
function swatAt(p, who) {
  const s = p.x > headPos.x + (S.lastPaw === "L" ? -0.12 : 0.12) ? "L" : "R", m = arms[s]; if (m.act === "swat") return false;
  S.lastPaw = s; m.act = "swat"; m.t = 0; m.aim.copy(p); m.who = who; m.hitDone = false; return true;
}
function stepArms(dt) {
  for (const s of ["L", "R"]) {
    const m = arms[s], rest = m.rest; m.to.copy(rest); m.tiltTo = 0; let sharp = 14;
    if (m.act === "swat") {
      m.t += dt; const t = m.t; if (m.who === "feather") m.aim.lerp(_a.copy(wand.end).addScaledVector(wand.vel, 0.05).add(_b.set(0, -0.22, 0)), 0.35);
      const sh = at("arm1_" + s, _c), reach = _d.copy(m.aim).sub(sh).clampLength(0, 1.16).add(sh);
      if (t < 0.13) { m.to.set(rest.x * 1.25, 1.12, 0.92); m.tiltTo = 0.7; sharp = 24; }
      else if (t < 0.30) { m.to.copy(reach); m.tiltTo = 1.15; sharp = 34; if (t > 0.20 && !m.hitDone) { m.hitDone = true; const d = m.pos.distanceTo(m.aim); if (m.who === "feather" && d < 0.55) hitFeather(m); else if (m.who === "brush") { sound("tap", 0.4); comb3.vel.set(m.k * -3.4, 3.2, 3.0); comb3.spin.v += m.k * 16; } else if (m.who === "hand") { sound("tap", 0.5); ch.push.v += 1; } else sound("tap", 0.12, 1.4); } }
      else if (t < 0.42) { m.to.copy(reach).lerp(rest, 0.35); m.to.y -= 0.25; m.tiltTo = 0.6; sharp = 18; } else if (t > 0.62) m.act = null;
    } else if (m.act === "give") { // 젤리 보여 주기
      m.t += dt; const sh = at("arm1_" + s, _c); m.to.set(sh.x + 0.36 * m.k, sh.y + 0.10, sh.z + 0.86 - 0.10 * m.press); m.tiltTo = 1.62; sharp = 9; m.press = damp(m.press, ptr.down && ptr.hold === "paw" ? 1 : 0, 18, dt); if (m.t > 3.2 && !(ptr.down && ptr.hold === "paw")) m.act = null;
    } else if (ch.knead.x > 0.03) { // 꾹꾹이
      const w = Math.sin(S.t * 5.2 + (m.k > 0 ? 0 : Math.PI)); m.to.y += Math.max(0, w) * 0.20 * ch.knead.x; m.to.z += Math.max(0, w) * 0.05; m.tiltTo = Math.max(0, w) * 0.35 * ch.knead.x; sharp = 20;
    }
    const k = 1 - Math.exp(-sharp * dt); m.pos.lerp(m.to, k); m.tilt += (m.tiltTo - m.tilt) * k;
  }
}
function hitFeather(m) {
  const d = _a.set(m.k * -2.2 + rand(-1, 1), rand(0.6, 2.4), rand(0.6, 1.8)), n = wand.N - 1; for (let i = n - 3; i <= n; i++) wand.old[i].copy(wand.pts[i]).addScaledVector(d, -0.020 * (i - n + 4) / 4);
  sound("tap", 0.4); sound("tag", 0.10, 1.25); S.hits++; S.hitT = S.t; S.excite = Math.min(1, S.excite + 0.25); tell(S.hits % 5 === 0 ? "냥펀치 " + S.hits + "번째!" : "잡았다!", 0.9); if (S.hits % 6 === 0) sound("trill", 0.3, 1.1);
}
const onPlane = (z, out) => { // 화면 위의 점을 고양이 앞 z 거리의 평면으로
  ray.setFromCamera(ndc.set(ptr.x, ptr.y), camera); const n = _d.set(0, 0, 1).applyQuaternion(_q.setFromAxisAngle(AY, view.yaw.x)), o = ray.ray.origin, d = ray.ray.direction, k = (z - o.dot(n)) / Math.min(d.dot(n), -0.05); return out.copy(o).addScaledVector(d, k);
};

function alive(dt, tailTo, amp, spd) { // 깜빡임, 귀 쫑긋, 꼬리, 숨
  const c = ch;
  S.nextBlink -= dt; if (S.nextBlink < 0 && S.blinkT < 0) { S.blinkT = 0; S.nextBlink = rand() < 0.18 ? 0.28 : rand(2.2, 6); }
  if (S.blinkT >= 0) { S.blinkT += dt; const u = S.blinkT / S.blinkLen; blink = Math.sin(clamp(u) * 3.14159); if (u >= 1) { S.blinkT = -1; blink = 0; } }
  S.nextTwitch -= dt; if (S.nextTwitch < 0) { S.nextTwitch = rand(2, 7); (rand() < 0.5 ? c.earL : c.earR).v += rand(9, 17) * (rand() < 0.5 ? 1 : -1); }
  tail.to = tailTo; tail.amp = damp(tail.amp, amp, 2, dt); tail.speed = damp(tail.speed, spd, 2, dt);
  breathPh += dt * 6.283 * (S.asleep ? 0.22 : lerp(0.34, 0.6, S.excite)); furU.uWind.value = 0.035;
  const half = Math.floor(breathPh / 3.14159 + 0.5); if (half !== S.half) { S.half = half; if (S.asleep) sound(half % 2 ? "exhale" : "inhale", half % 2 ? 0.05 : 0.035); }   // 자는 숨소리는 가슴이 오르내리는 때에 맞춘다
}
/** 걸어 들어오는 동안의 마음: 앞을 보며 걷다가 이쪽을 알아보고, 방석에 앉으면 인사한다 */
function stroll(dt) {
  const c = ch; S.t += dt; S.sayT -= dt; const left = gait.end - gait.g;
  if (gait.sit > 0) gait.sit = Math.min(1, gait.sit + dt / SIT); else { gait.g += dt * gait.pace * lerp(0.86, 1, sstep(0, 2.2, left)); if (left < -0.42) gait.sit = 1e-4; }
  const see = Math.max(sstep(0.30, 0.46, gait.g / gait.end), gait.sit), ahead = pathAt(gone(gait.g) + 2.6), t = _e.set(ahead.x, headPos.y - 0.15, ahead.z).lerp(camera.position, see), dx = t.x - headPos.x, dy = t.y - headPos.y - 0.05, dz = t.z - headPos.z; let yaw = Math.atan2(dx, dz) - gait.a; yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  for (const k of ["push", "nod", "stretch", "leanF", "leanX", "wig", "happy", "angry", "earFlat", "jaw", "tongue", "curl", "cross", "puff", "knead", "sleep"]) c[k].t = 0;
  c.yaw.t = clamp(yaw, -1.0, 1.0); c.up.t = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.4, 0.4) - 0.05 * (1 - see); c.roll.t = -0.06 * c.yaw.t; c.lid.t = 0.95; c.earF.t = 0.8; c.whisk.t = 0.35; c.pupil.t = lerp(0.42, 0.66, c.night.x); c.night.t = S.night ? 1 : 0; c.ex.t = clamp(yaw - c.yaw.x * 0.97, -0.42, 0.42); c.ey.t = 0;
  alive(dt, gait.sit > 0.25 ? "wrap" : "walk", 0.06, 0.9); bodySwap(sstep(0.40, 0.55, gait.sit)); furU.uSwell.value = sstep(0.40, 0.98, gait.sit); seat.value = sstep(0.2, 0.9, gait.sit); S.purr = 0; S.look.copy(camera.position);
  tell(gait.sit > 0 ? "폭신" : gait.g < gait.end * 0.55 ? "사뿐사뿐…" : "키위가 와요");
  if (gait.sit >= 1) home();
}
function home() { // 놀이 시작
  settle(); S.stage = "home"; document.body.classList.add("home"); S.sayT = 0; S.lookT = 3; S.wander.copy(camera.position); act("meow", 0.95, { len: 0.72 }); sound("meow", 0.34); tell("키위가 왔어요!", 2.6); ptr.moved = 0; ch.leanF.v -= 0.35;
}
function think(dt) {
  const c = ch, A = S.act; S.t += dt; S.sayT -= dt; ptr.moved += dt; S.swat -= dt;
  if (A) { A.t += dt; if (A.t > A.dur) S.act = null; }
  if (S.tool !== "hand" && ptr.moved > 40 && !ptr.down) setTool("hand");   // 장난감을 그냥 두면 내려놓는다. 그래야 고양이도 화면도 쉰다
  let interest = 0, lid = 0.87, happy = 0, angry = 0, earF = 0.15, flat = 0, jaw = 0, tongue = 0, curl = 0, whisk = 0, roll = 0, up = 0, push = 0, stretch = 0, leanF = 0, leanX = 0, wig = 0, tailTo = "wrap", amp = 0.05, spd = 0.35, cross = 0, puff = 0, knead = 0, nod = 0, pupil = lerp(0.46, 0.70, c.night.x);
  const tgt = _e;

  // 쓰다듬기, 빗질
  const hit = ptr.hit, brushing = S.tool === "brush" && ptr.down; let like = 0;
  if ((S.tool === "hand" || brushing) && hit && !ptr.drag && !(brushing && (acting("startle") || acting("hiss")))) {
    like = (brushing ? COMBED : LIKES)[hit.zone] || 0;
    if (ptr.prev) {
      const d = _a.copy(hit.b).sub(ptr.prev), l = d.length();
      if (l > 0.0008 && l < 0.7) {
        if (brushing) like = brushBy(hit, d, l); else stroke(hit.b, d, ptr.down ? 1 : 0.75);
        wake(false); if (S.asleep) S.pet += l * 0.1;
        if (like > 0) { S.pet = Math.min(1, S.pet + l * 0.42 * like); S.annoyed = Math.max(0, S.annoyed - l * 0.3); } else { S.annoyed = Math.min(1.1, S.annoyed + l * (ptr.down ? 0.34 : 0.15) * -like); S.pet = Math.max(0, S.pet - l * 0.4); }
        S.zone = hit.zone;
      }
    }
    ptr.prev = (ptr.prev || v3()).copy(hit.b);
  } else ptr.prev = null;
  S.pet = Math.max(0, S.pet - dt * (hit && like > 0 && ptr.moved < 0.6 ? 0.05 : 0.30)); S.annoyed = Math.max(0, S.annoyed - dt * 0.16); S.excite = Math.max(0, S.excite - dt * 0.22);
  if (ptr.moved > 0.02) ptr.speed = damp(ptr.speed || 0, 0, 8, dt);
  const pet = S.pet, side = hit ? clamp((hit.w.x - headPos.x) / 0.6, -1, 1) : 0, onHead = hit && ["crown", "cheek", "chin", "ear", "face"].includes(S.zone);
  if (pet > 0.12) {
    happy = sstep(0.25, 0.55, pet); lid = lerp(0.87, 0.02, sstep(0.18, 0.55, pet)); flat = 0.18 * pet; spd = 0.30; amp = 0.07; whisk = 0.2; tailTo = pet > 0.45 && S.zone === "back" ? "up" : tailTo;
    if (onHead) { roll = -side * 0.24 * pet; push = side * 1.3 * pet; if (S.zone === "chin") up = 0.42 * pet; else if (S.zone === "crown") up = 0.14 * pet; } else if (S.zone === "back") { up = 0.12 * pet; leanF = -0.05 * pet; }
    if (pet > 0.55) S.petTime += dt; if (S.petTime > 4) knead = sstep(0.35, 0.6, pet);
    S.heart -= dt * pet; if (S.heart < 0 && pet > 0.5) { S.heart = rand(0.45, 0.9); float("heart", _a.copy(headPos).add(_b.set(rand(-0.5, 0.5), 0.62, 0.2)), rand(0.07, 0.12)); }
    tell(S.tool === "brush" ? (S.zone === "back" ? "등을 빗어 주면 시원하대요" : S.zone === "chest" ? "가슴 털이 폭신폭신해요" : "쓱쓱, 기분이 좋대요") : knead > 0.5 ? "기분이 좋아서 꾹꾹이를 해요" : S.zone === "chin" && pet > 0.5 ? "턱 밑을 제일 좋아해요" : pet > 0.35 ? "골골골…" : S.said);
  } else S.petTime = Math.max(0, S.petTime - dt);
  if (S.annoyed > 0.2 && pet < 0.3) {
    const a = S.annoyed; angry = a; flat = Math.max(flat, a * 1.0); lid = lerp(0.87, 0.70, a); spd = 1.1; amp = 0.20 * a; tailTo = "side"; interest = 0.9; pupil = lerp(pupil, 0.60, a); whisk = -0.4 * a;
    if (hit) tgt.copy(hit.w); else tgt.copy(S.look);
    tell(S.t - S.against < 1.2 ? "결을 거슬러 빗으면 싫어해요" : S.zone === "tail" ? "꼬리는 싫어해요" : S.zone === "belly" ? "배는 함정이에요. 조심하세요" : S.zone === "paw" ? "발은 간지럽대요" : "거긴 별로래요");
    if (a > 0.85 && hit && S.swat < 0) { S.swat = 1.1; if (S.tool === "brush") swatAt(brush.position, "brush"); else swatAt(hit.w, "hand"); sound("grump", 0.5); S.annoyed = 0.45; S.sayT = 0; tell("냥펀치!", 1.4); if (S.zone === "tail") { c.puff.v += 16; tail.flick = 1.6; } }
  }

  // 장난감
  if (S.tool === "feather") {
    interest = 1; tgt.copy(wand.end); const sp = wand.vel.length(), d = _a.copy(wand.end).sub(_b.set(0, 1.25, 0.35)).length(), front = wand.end.z > 0.5;
    if (sp > 0.8) { S.excite = Math.min(1, S.excite + dt * 0.5); wake(true); } pupil = lerp(0.55, 0.78, S.excite); earF = 1; whisk = 0.9; lid = 1.02; tailTo = "side"; spd = 0.8 + S.excite; amp = 0.12 + 0.10 * S.excite;
    leanF = 0.10 * S.excite; wig = sp < 1.2 && S.excite > 0.35 && d < 2.2 ? S.excite : 0; leanX = clamp(wand.end.x * 0.06, -0.10, 0.10);
    if (d < 1.72 && front && S.swat < 0 && S.excite > 0.18) { if (swatAt(wand.end, "feather")) { S.swat = rand(0.35, 0.8); leanF += 0.1; } }
    if (S.t - S.hitT > 2.5) tell(HINT.feather);
  }
  if (S.tool === "churu") {
    interest = 1; tgt.copy(churu.tip); const d = churu.tip.distanceTo(mouthPos), empty = churu.left <= 0; pupil = 0.66; earF = 0.9; whisk = 0.7; if (d < 2.4) wake(true);
    if (!empty) {
      stretch = sstep(1.5, 0.35, d) * 0.9; leanF = 0.10 * sstep(1.6, 0.4, d); leanX = clamp((churu.tip.x - headPos.x) * 0.12, -0.12, 0.12);
      churu.on = damp(churu.on, d < 0.46 ? 1 : 0, 9, dt);
      if (churu.on > 0.4) { // 할짝할짝
        const p = (churu.lick += dt * 3.3) % 1; tongue = 0.35 + 0.85 * Math.max(0, Math.sin(p * 6.283)); curl = 0.4 + 0.8 * Math.sin(p * 6.283 + 1.1); jaw = 0.20 + 0.08 * Math.sin(p * 6.283); lid = 0.50; happy = 0.55; nod = Math.sin(p * 6.283) * -0.05; tailTo = "up"; amp = 0.10; spd = 0.6; churu.left -= dt * 0.13; S.pet = Math.max(S.pet, 0.12);
        if (Math.floor(churu.lick) !== churu.n) { churu.n = Math.floor(churu.lick); sound("lick", 0.42); } tell("챱챱챱…");
        S.heart -= dt; if (S.heart < 0) { S.heart = 1.1; float("heart", _a.copy(headPos).add(_b.set(rand(-0.5, 0.5), 0.62, 0.2)), 0.09); }
      } else tell(d < 1.5 ? "츄르 냄새를 맡았어요" : HINT.churu);
      if (churu.left <= 0) { churu.cool = 4.5; act("lips", 1.6); S.sayT = 0; tell("다 먹었어요. 금방 새 츄르가 나와요", 3); S.pet = 0.5; }
    } else { churu.on = 0; churu.cool -= dt; interest = 0.5; if (churu.cool <= 0) { churu.left = 1; sound("pop", 0.3); S.sayT = 0; } }
  }

  // 무엇을 볼까
  S.lookT -= dt;
  if (!interest) {
    if (hit && !onHead && pet < 0.2 && ptr.moved < 2) { tgt.copy(hit.w); interest = 0.7; }
    else if (ptr.in && ptr.moved < 2.6 && !hit) { onPlane(2.6, tgt); interest = 0.9; pupil += clamp((ptr.speed || 0) * 0.05, 0, 0.12); earF = 0.7; }
    else { if (S.lookT < 0) { S.lookT = rand(1.6, 4.5); if (rand() < 0.62) S.wander.copy(camera.position); else S.wander.set(rand(-6, 6), rand(0.6, 5), 6); } tgt.copy(S.wander); interest = 0.75; }
  }
  if (acting("startle") || acting("hiss")) tgt.copy(brush.position).lerp(camera.position, acting("hiss") ? 0.9 : 0.5);   // 빗을 흘깃 보고 이쪽을 쳐다본다
  if (acting("meow") || arms.L.act === "give" || arms.R.act === "give") { tgt.copy(camera.position); interest = 1; }
  S.look.lerp(tgt, 1 - Math.exp(-14 * dt));
  const dx = S.look.x - headPos.x, dy = S.look.y - headPos.y - 0.05, dz = S.look.z - headPos.z, yaw = Math.atan2(dx, Math.max(dz, 0.12)), pit = Math.atan2(dy, Math.hypot(dx, dz)), quiet = 1 - sstep(0.2, 0.6, pet) * (onHead ? 0.85 : 0.5);
  if (Math.abs(yaw - S.aimX) > 0.05 || Math.abs(pit - S.aimY) > 0.05 || S.aimX === undefined) { S.aimX = yaw; S.aimY = pit; }

  // 졸음
  const calm = S.tool === "hand" && ptr.moved > 5 && pet < 0.05;
  if (calm && !S.act) S.sleepy = Math.min(1.05, S.sleepy + dt / (S.night ? 20 : 38)); else if (!calm && !S.asleep) S.sleepy = Math.max(0, S.sleepy - dt * 0.6);
  if (S.sleepy > 0.55 && !S.asleep) { const k = sstep(0.55, 1, S.sleepy), w = (S.t * 0.34) % 1; lid = Math.min(lid, lerp(0.75, 0.18, k) + 0.25 * sstep(0.86, 0.92, w)); nod = 0.55 * k * sstep(0.1, 0.85, w) * sstep(0.94, 0.88, w); interest *= 1 - k * 0.7; tell("꾸벅꾸벅 졸고 있어요"); if (S.sleepy > 0.62 && !S.yawned) { S.yawned = true; act("yawn", 2.5); sound("yawn", 0.32); } }
  if (S.sleepy < 0.3) S.yawned = false;
  if (S.sleepy >= 1 && !S.asleep) S.asleep = true;
  if (S.asleep) { lid = 0; happy = 0.12; interest = 0; flat = 0.1; earF = 0; tailTo = "wrap"; amp = 0.02; spd = 0.12; S.z -= dt; if (S.z < 0) { S.z = 1.5; float("z", _a.copy(headPos).add(_b.set(0.50, 0.55, 0.3)), 0.13); } tell("잠들었어요. 살살 쓰다듬으면 깨요"); if (S.pet > 0.14 || S.annoyed > 0.12) wake(true); }

  // 짧은 동작들
  if (A) {
    const u = A.t / A.dur;
    if (A.name === "yawn") { const k = sstep(0.08, 0.36, u) * sstep(0.92, 0.66, u); jaw = k * 1.05; lid = lerp(lid, 0, sstep(0.05, 0.25, u) * sstep(1, 0.8, u)); happy = 0.6 * k; up += 0.32 * k; flat = 0.55 * k; tongue = 0.35 * k; curl = 0.9 * k; whisk = 0.9 * k; interest *= 1 - k; }
    if (A.name === "lips") { const k = Math.max(0, Math.sin(u * 6.283 * 2)); tongue = k * 1.0; curl = 1.3 * k; jaw = 0.12 * k; lid = 0.55; happy = 0.5; }
    if (A.name === "meow") { const k = Math.sin(clamp(A.t / A.len) * 3.14) ** 0.8; jaw = 0.42 * k; up += 0.10 * k; whisk = 0.4 * k; interest = 1; lid = Math.min(lid, 0.9); }
    if (A.name === "boop") { cross = sstep(0, 0.12, u) * sstep(0.62, 0.45, u) * 0.42; lid = u < 0.5 ? 1.05 : 0.02; happy = 0.7; pupil = 0.62; interest = 0.2; if (u > 0.5 && !A.done) { A.done = true; sound("sniff", 0.45); c.nod.v += 5; float("heart", _a.copy(nosePos).add(_b.set(0.1, 0.25, 0.1)), 0.08); } }
    if (A.name === "wake") { lid = lerp(0.1, 1.05, sstep(0.1, 0.7, u)); interest = u; }
    if (A.name === "kiss") { const k = sstep(0, 0.35, u) * sstep(1, 0.62, u); lid = lerp(0.8, 0, k); happy = 0.35; interest = 1; if (u > 0.42 && !A.done) { A.done = true; float("heart", _a.copy(headPos).add(_b.set(0, 0.7, 0.3)), 0.12); sound("pop", 0.18); } }
    if (A.name === "tilt") { const k = sstep(0, 0.2, u) * sstep(1, 0.8, u); roll += A.dir * 0.36 * k; earF = 1; pupil += 0.1 * k; interest = 1; }
    if (A.name === "startle") { const k = sstep(0, 0.05, u) * sstep(1, 0.5, u); lid = lerp(lid, 1.17, k); happy = angry = 0; pupil = lerp(pupil, 0.80, k); earF = 1; flat = 0; puff = 0.40 * k; leanF = -0.15 * k; up += 0.12 * k; whisk = 0.9 * k; interest = 1; tailTo = "up"; }
    if (A.name === "hiss") { const k = sstep(0, 0.07, u) * sstep(1, 0.70, u); jaw = 0.82 * k; tongue = 0.22 * k; curl = 0.9 * k; angry = 1; happy = 0; flat = 1.15 * k; puff = 0.75 * k; lid = 0.80; leanF = -0.08 * k; whisk = -0.5 * k; interest = 1; pupil = 0.62; tailTo = "side"; spd = 1.6; amp = 0.22; if (u > 0.30 && !A.done) { A.done = true; swatAt(brush.position, "brush"); } }
    if (A.name === "look") { pupil = S.night ? 0.8 : 0.1; earF = 1; lid = S.night ? 1.12 : 0.5; }
  } else if (!S.asleep && S.tool === "hand" && pet < 0.05 && S.sleepy < 0.4) {
    S.nextAct -= dt; if (S.nextAct < 0) { S.nextAct = rand(7, 14); const r = rand(); if (r < 0.40) act("tilt", 1.7, { dir: rand() < 0.5 ? -1 : 1 }); else if (r < 0.62) act("lips", 1.0); else tail.flick = 1.2; }
    // 눈인사: 얼굴 앞에서 가만히 바라봐 주면 천천히 눈을 감았다 뜬다
    S.still = ptr.in && !hit && ptr.moved > 1.2 && ptr.moved < 6 && Math.abs(ptr.x) < 0.7 ? S.still + dt : 0; if (S.still > 1.4) { S.still = -9; act("kiss", 2.0); S.sayT = 0; tell("눈을 천천히 감았다 떠요. 고양이의 눈인사예요", 3); }
  }
  if ((S.tool === "hand" || S.tool === "brush") && pet < 0.05 && S.annoyed < 0.1 && S.sleepy < 0.4 && !S.act && !S.asleep) tell(S.tool === "brush" && sleek() > 0.66 ? "키위 털에서 윤이 나요" : HINT[S.tool]);
  if (S.gleam < 1) { S.gleam = Math.min(1, S.gleam + dt / 1.5); groomAll(dt * 2.6); } else if (S.neat > 1 && sleek() < 0.45) S.neat = 1; furU.uGleam.value = S.gleam < 1 ? lerp(3.9, -0.6, S.gleam) : -9;

  // 목표값을 용수철에 넘긴다
  const near = S.tool === "churu" ? 0.7 : 1, fy = clamp(yaw * near, -1.05, 1.05) * interest * quiet, fu = clamp(pit, -0.60, 0.62) * interest * quiet;
  c.yaw.t = fy + (onHead && pet > 0.1 ? side * 0.10 * pet : 0); c.up.t = fu + up; c.roll.t = roll + fy * -0.06; c.push.t = push; c.nod.t = nod; c.stretch.t = stretch; c.leanF.t = leanF; c.leanX.t = leanX; c.wig.t = wig;
  c.lid.t = lid; c.happy.t = happy; c.angry.t = angry; c.earF.t = earF; c.earFlat.t = flat; c.jaw.t = jaw; c.tongue.t = tongue; c.curl.t = curl; c.whisk.t = whisk; c.cross.t = cross; c.pupil.t = clamp(pupil, 0.08, 0.80); c.puff.t = puff; c.knead.t = knead; c.sleep.t = S.asleep ? 1 : 0; c.night.t = S.night ? 1 : 0;
  S.saccade -= dt; if (S.saccade < 0) { S.saccade = rand(0.3, 1.4); S.eyeX = rand(-0.03, 0.03); S.eyeY = rand(-0.02, 0.02); }
  c.ex.t = clamp((S.aimX * interest - c.yaw.x * 0.97) + S.eyeX, -0.42, 0.42) * (S.asleep ? 0 : 1); c.ey.t = clamp((S.aimY * interest - (c.up.x - c.nod.x) - c.leanF.x * 0.2) + S.eyeY, -0.32, 0.32) * (S.asleep ? 0 : 1);
  alive(dt, tailTo, amp, spd);
  S.purr = damp(S.purr, Math.max(S.asleep ? 0 : sstep(0.15, 0.6, pet), churu.on * 0.6 * (S.tool === "churu" ? 1 : 0)), 2.5, dt);
}

/* ------------------------------------------------------------ 14. 누르기 */
function press() {
  if (S.tool !== "hand" || !ptr.hit) return;
  wake(false); S.zone = ptr.hit.zone; const near = (p, r) => { ray.setFromCamera(ndc.set(ptr.x, ptr.y), camera); return ray.ray.distanceToPoint(p) < r && _a.copy(p).sub(ptr.hit.w).dot(ray.ray.direction) < 0.3; };   // 털보다 한참 뒤에 있으면(뒤통수에서 코 누르기) 닿지 않는다
  if (near(tagPos, 0.29)) { wake(true); ptr.hold = "tag"; ch.tagX.v += rand(4, 7) * (rand() < 0.5 ? -1 : 1); ch.tagZ.v += 3; sound("tag", 0.22); ch.earL.v += 8; ch.earR.v += 8; S.sayT = 0; tell("키위! 하고 부르니 돌아봐요", 1.6); act("tilt", 1.2, { dir: 1 }); return; }
  if (S.asleep) { wake(true); return; }
  if (near(nosePos, 0.13)) { ptr.hold = "nose"; act("boop", 1.1); S.sayT = 0; tell("코 톡!", 1.6); return; }
  if (ptr.hit.zone === "paw") { const m = arms[ptr.hit.w.x > 0 ? "L" : "R"]; ptr.hold = "tap"; if (m.act === "give") { ptr.hold = "paw"; sound("pop", 0.3, 0.8); S.sayT = 0; tell("말랑말랑!", 1.2); } return; }
  ptr.hold = "tap";
}
function release() {
  const quick = performance.now() - ptr.t0 < 280 && Math.hypot(ptr.px - ptr.sx, ptr.py - ptr.sy) < 8;
  if (quick && ptr.hold === "tap" && ptr.hit && (!S.act || acting("tilt") || acting("lips"))) {
    const m = arms[ptr.hit.w.x > 0 ? "L" : "R"];
    if (ptr.hit.zone === "paw") { if (!m.act) { m.act = "give"; m.t = 0; m.press = 0; sound("mew", 0.28, 1.05); S.sayT = 0; tell("말랑한 젤리를 보여 줘요. 눌러 보세요", 2.2); } } else
    if (LIKES[ptr.hit.zone] > 0.5) { const len = 0.72; act("meow", 0.95, { len }); sound("meow", 0.42); S.sayT = 0; tell("야옹", 1.4); } else S.annoyed = Math.min(1, S.annoyed + 0.3);
  }
  ptr.hold = "";
}

/* ------------------------------------------------------------ 15. 손가락·마우스·단추 */
const setPtr = (e) => { const r = canvas.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width * 2 - 1, y = 1 - (e.clientY - r.top) / r.height * 2; ptr.speed = Math.min(20, (ptr.speed || 0) * 0.7 + Math.hypot(x - ptr.x, y - ptr.y) * 18); ptr.x = x; ptr.y = y; ptr.px = e.clientX; ptr.py = e.clientY; ptr.in = true; ptr.moved = 0; ptr.touch = e.pointerType === "touch"; };
const fingers = new Map(); let pinch = 0;
canvas.addEventListener("pointermove", (e) => {
  if (ptr.down && e.pointerType === "mouse" && !e.buttons) lift(e);   // 오른쪽 클릭 메뉴 때문에 떼는 신호를 놓친 경우
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(pinch / d); pinch = d; return; }
  const px = ptr.px, py = ptr.py; setPtr(e);
  if (ptr.drag) { view.yaw.t -= (e.clientX - px) * 0.0075; view.pitch.t = clamp(view.pitch.t + (e.clientY - py) * 0.004, 0.0, 0.62); }
});
canvas.addEventListener("pointerdown", (e) => {
  if (e.button || S.stage !== "home") return;
  startAudio(); fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size > 1) { ptr.drag = null; ptr.down = false; pinch = 0; return; }
  try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* 합성 이벤트 */ }
  setPtr(e); ptr.down = true; ptr.t0 = performance.now(); ptr.sx = e.clientX; ptr.sy = e.clientY; const touchy = S.tool === "hand" || S.tool === "brush"; ptr.hit = touchy ? pick(ptr.x, ptr.y) : null; ptr.prev = null;
  if (touchy && !ptr.hit && !(S.tool === "brush" && pick.near < 0.16)) ptr.drag = true; else { press(); canvas.toggleAttribute("data-pet", true); }   // 빗질은 고양이 바로 바깥에서 시작해도 된다
});
const lift = (e) => { startAudio(); fingers.delete(e.pointerId); pinch = 0; if (ptr.down) release(); ptr.down = false; ptr.drag = null; canvas.toggleAttribute("data-pet", false); if (e.pointerType === "touch") { ptr.in = S.tool !== "hand"; ptr.hit = null; } };
canvas.addEventListener("pointerup", lift); canvas.addEventListener("pointercancel", lift);
canvas.addEventListener("pointerleave", (e) => { if (!ptr.down && e.pointerType !== "touch") { ptr.in = false; ptr.hit = null; } });
canvas.addEventListener("keydown", (e) => { // 키보드: 스페이스·엔터로 머리 쓰다듬기
  if ((e.key !== " " && e.key !== "Enter") || S.stage !== "home") return; e.preventDefault(); startAudio();
  if (S.tool === "brush") { // 빗을 든 채로 누르면 덜 빗은 데를 한 번 빗는다
    let i = 0; for (let n = 0; n < 60; n++) { const j = pickIds[Math.floor(rand(pickIds.length))]; if (facing[j] && COMBED[zoneOf(j)] > 0) { i = j; if (gr[j] < 0.6) break; } }
    const h = { zone: zoneOf(i), i, b: v3().fromArray(pos0, i * 3), f: v3().fromArray(flow0, i * 3).normalize() }, d = h.f.clone().multiplyScalar(0.12); wake(true); S.zone = h.zone; ptr.moved = 0;
    for (let n = 0; n < 8; n++) { h.b.add(d); const like = brushBy(h, d, 0.12); if (S.act) break; S.pet = clamp(S.pet + 0.07 * like); } return;
  }
  if (S.tool !== "hand") setTool("hand");
  wake(true); S.zone = "crown"; S.pet = Math.min(1, S.pet + 0.45); ptr.moved = 0; stroke(v3(rand(-0.2, 0.2), 2.95, 0.35), v3(0, -0.02, -0.12), 1);
});
const zoom = (k) => { if (S.stage !== "home") return; ptr.moved = Math.min(ptr.moved, 1.5); view.zoom.t = clamp(view.zoom.t * k, 0.45, 1.35); };
canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -60, 60) * 0.0022)); }, { passive: false });
function setTool(t) {
  S.tool = t; canvas.dataset.tool = t; document.querySelectorAll("nav [data-tool]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tool === t));
  for (const k in toys) toys[k].visible = k === t; ptr.hit = null; S.hits = 0; S.sayT = 0; tell(HINT[t], 1.5); if (t !== "hand") { wake(true); ptr.moved = 1; }
  if (t === "brush") { comb3.p.set(1.55, 1.75, 1.7); comb3.off.set(0, 0, 0); comb3.vel.set(0, 0, 0); }
  if (t === "feather") { S.excite = 0.3; const p = v3(0.9, 3.2, 1.55); wand.tip.copy(p); wand.pts.forEach((q, i) => { q.copy(p); q.y -= i * 0.115; wand.old[i].copy(q); }); wand.end.copy(wand.pts[wand.N - 1]); } if (t === "churu") { churu.left = 1; churu.cool = 0; churu.tip.set(1.5, 1.6, 1.6); }
}
function setNight(n) { S.night = n; document.documentElement.toggleAttribute("data-night", n); const b = $("#b-light"); b.querySelector("span").textContent = n ? "불 켜기" : "불 끄기"; wake(true); act("look", 1.3); S.sayT = 0; tell(n ? "어두워지자 눈이 빛나요" : "눈이 부셔요", 2.4); sound("trill", 0.25); }
function setSound(on) { audio.on = on; startAudio(); if (audio.out) audio.out.gain.setTargetAtTime(on ? 0.9 : 0, audio.ctx.currentTime, 0.05); const b = $("#b-sound"); b.toggleAttribute("data-mute", !on); b.querySelector("span").textContent = on ? "소리 켬" : "소리 끔"; if (on) sound("mew", 0.3); }
document.querySelectorAll("nav [data-tool]").forEach((b) => b.addEventListener("click", () => { startAudio(); setTool(b.dataset.tool); }));
$("#b-light").addEventListener("click", () => { startAudio(); setNight(!S.night); });
$("#b-sound").addEventListener("click", () => setSound(!audio.on));
const door = $("#door");
door.addEventListener("click", () => { // 빈 방석을 누르면 키위가 들어온다
  if (S.stage !== "door") return; startAudio(); S.stage = "walk"; ptr.in = false; ptr.moved = 0; document.body.classList.add("come"); setTimeout(() => door.remove(), 900); canvas.tabIndex = 0; canvas.focus({ preventScroll: true });
  if (gentle.matches) { home(); return; } comeIn(); sound("tag", 0.05, 1.1); tell("사뿐사뿐…", 1.2);
});
document.addEventListener("visibilitychange", () => { if (audio.ctx) document.hidden ? audio.ctx.suspend() : audio.ctx.resume(); }); // 탭을 가리면 골골 소리도 멈춘다

/* ------------------------------------------------------------ 16. 화면 크기, 조명, 매 순간
   기기가 뜨거워지지 않게 1초에 그리는 횟수(pace)와 한 번에 칠하는 점의 수(budget)에 한도를 둔다 */
const pace = { on: true, busy: 30, calm: 20, nap: 12, away: 8, rest: 4 };   // rest: 잠든 채 2분 넘게 아무도 안 만질 때
const quality = { max: 1.5e6, budget: 1.5e6, layers: 0, unit: 100, late: 0, wait: 2, patience: 20 };
const gentle = matchMedia("(prefers-reduced-motion: reduce)");
function resize() {
  placeProps(innerWidth / Math.max(1, innerHeight));
  const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight), foot = $("footer").offsetHeight + 26, usable = Math.max(h - foot, h * 0.6);
  const dpr = clamp(Math.sqrt(quality.budget / (w * h)), 0.5, Math.min(2, Math.max(1.5, devicePixelRatio)));
  renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); camera.aspect = w / h;
  const tan = Math.tan(camera.fov * Math.PI / 360), needH = 4.55 * h / usable, needW = 4.1; view.dist = Math.max(needH / 2 / tan, needW / 2 / (tan * camera.aspect)) + 1.2;
  quality.unit = h * dpr / (2 * tan * view.dist);          // 모델 1만큼이 화면에서 차지하는 점의 수
  camera.setViewOffset(w, h, 0, Math.round((h - usable) / 2), w, h); camera.updateProjectionMatrix();
}
let resized = false;                                       // 크기는 그리기 직전에 바꾼다. 따로 바꾸면 화면이 한 번씩 빈다
addEventListener("resize", () => { resized = true; }); resize();
if (document.fonts) document.fonts.onloadingdone = () => { resized = true; };
function light(n) {
  mixCol(L.uKeyCol.value, DAY.key, NIGHT.key, n, DAY.keyI, NIGHT.keyI); mixCol(L.uSky.value, DAY.sky, NIGHT.sky, n, DAY.skyI, NIGHT.skyI); mixCol(L.uGround.value, DAY.ground, NIGHT.ground, n, DAY.groundI, NIGHT.groundI); mixCol(L.uRimCol.value, DAY.rim, NIGHT.rim, n, DAY.rimI, NIGHT.rimI);
  mixCol(roomU.uWall.value, DAY.wall, NIGHT.wall, n); mixCol(roomU.uFloor.value, DAY.floor, NIGHT.floor, n); mixCol(roomU.uGobo.value, DAY.gobo, NIGHT.gobo, n, DAY.goboI, NIGHT.goboI); L.uNight.value = n;
  key.color.lerpColors(DAY.key, NIGHT.key, n); key.intensity = lerp(DAY.keyI, NIGHT.keyI, n) * 0.95; rimLight.color.lerpColors(DAY.rim, NIGHT.rim, n); rimLight.intensity = lerp(1.2, 1.1, n); hemi.color.lerpColors(DAY.sky, NIGHT.sky, n); hemi.groundColor.lerpColors(DAY.ground, NIGHT.ground, n); hemi.intensity = lerp(0.8, 0.5, n); scene.environmentIntensity = lerp(DAY.env, NIGHT.env, n); whiskerMat.emissiveIntensity = lerp(0.25, 0.12, n);
}
/** 그림자를 계산하는 상자. 걸어오는 동안은 키위가 있는 쪽으로 넓힌다 */
const box = key.shadow.camera, sideDir = v3(KEY_DIR.z, 0, -KEY_DIR.x).normalize(), highDir = sideDir.clone().cross(KEY_DIR).negate();
function shadowBox() {
  let r = 3.6, b = -3.75; if (gait.on) { _a.set(gait.x, -0.47, gait.z).sub(key.target.position); r = Math.max(r, _a.dot(sideDir) + 1.9); b = Math.min(b, _a.dot(highDir) - 1.0); }
  if (Math.abs(box.right - r) > 0.01 || Math.abs(box.bottom - b) > 0.01) { box.right = r; box.bottom = b; box.updateProjectionMatrix(); }
}
const churuQ = new Q4(), STEP = 1 / 60; let left = 0;
function advance(dt) {
  const touchy = S.tool === "hand" || S.tool === "brush";
  if (S.stage === "home" && ptr.in && touchy && !ptr.drag && !(ptr.touch && !ptr.down)) { if (ptr.moved < 0.25 || !ptr.hit) ptr.hit = pick(ptr.x, ptr.y); } else if (!touchy || !ptr.in) ptr.hit = null;
  left = Math.min(left + dt, STEP * 8);
  while (left >= STEP) {
    left -= STEP; for (const k of ["yaw", "pitch", "zoom"]) view[k].step(STEP);
    if (S.stage === "door") { S.t += STEP; L.uTime.value = S.t; continue; }                       // 아직 빈 방석
    if (S.stage === "walk") stroll(STEP); else think(STEP); for (const k in ch) ch[k].step(STEP); stepArms(STEP);
    if (S.tool === "feather") { if (ptr.in || ptr.moved < 1) onPlane(1.55, _a).y += 0.75; else _a.set(0.9 + Math.sin(S.t * 1.3) * 0.5, 2.9 + Math.sin(S.t * 2.1) * 0.15, 1.55); stepWand(STEP, _a.clone()); }
    if (S.tool === "churu") { if (ptr.in) { onPlane(1.42, _a); } else _a.set(1.3, 1.75 + Math.sin(S.t * 1.8) * 0.04, 1.5); churu.tip.lerp(_a, 1 - Math.exp(-15 * STEP)); }
    if (S.tool === "brush") stepBrush(STEP);
    L.uTime.value = S.t; furU.uPuff.value = Math.max(0, ch.puff.x) + S.annoyed * 0.12; applyPose(STEP, S.t);
  }
  stepComb(dt); stepFloaters(dt); light(clamp(ch.night.x)); shadowBox(); spots[0].set(gait.x, gait.z, 0.9, gait.on ? 0.55 * sstep(1.6, 2.6, seatR(gait.x, gait.z)) : 0); if (S.tool === "feather") drawWand();
  if (S.tool === "churu") { churu.body.position.copy(churu.tip); churuQ.setFromAxisAngle(AY, view.yaw.x).multiply(_q.setFromAxisAngle(AZ, 0.62)).multiply(_q2.setFromAxisAngle(AX, 0.42)); churu.body.quaternion.copy(churuQ); const k = churu.left > 0 ? 0.35 + 0.65 * churu.left : 0.01; churu.blob.scale.setScalar(k * (1 + 0.08 * Math.sin(churu.lick * 6.283) * churu.on)); }
  if (audio.purr) audio.purr.gain.setTargetAtTime(S.purr * 0.22, audio.ctx.currentTime, 0.12);
  const sway = ptr.in && !ptr.touch && !gentle.matches, d = view.dist * view.zoom.x, y = view.yaw.x + (sway ? ptr.x * 0.045 : 0), p = view.pitch.x - (sway ? ptr.y * 0.02 : 0), focus = lerp(2.15, 1.42, sstep(0.45, 1, view.zoom.x));
  camera.position.set(Math.sin(y) * d * Math.cos(p), focus + Math.sin(p) * d, Math.cos(y) * d * Math.cos(p)); camera.lookAt(0, focus, 0); camera.updateMatrixWorld();
}
function tune(ms, want) { // 털 겹 수는 화면에 보이는 크기에 맞추고, 느린 기기에서는 점의 수를 줄인다. 한참 괜찮으면 다시 늘려 본다
  const n = Math.round(clamp(quality.unit / view.zoom.x * 0.079, 13, 18)); if (n !== quality.layers) setLayers(quality.layers = n);
  quality.late = lerp(quality.late, ms > want * 1.35 ? 1 : 0, 0.05); quality.wait -= ms / 1000;
  const less = quality.late > 0.5 && quality.wait < 0 && quality.budget > 4e5, more = quality.late < 0.02 && quality.wait < -quality.patience && quality.budget < quality.max;
  if (more) quality.patience *= 1.6;
  if (less || more) { quality.budget = Math.min(quality.max, quality.budget * (less ? 0.7 : 1 / 0.7)); quality.late = 0; quality.wait = 2; resized = true; }
}
let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now(), ms = now - last, focused = window !== window.top || document.hasFocus();
  const busy = S.stage === "walk" || ptr.moved < (S.tool === "hand" ? 3 : 8) || S.act || S.pet > 0.05 || S.annoyed > 0.1 || arms.L.act || arms.R.act;
  const want = 1000 / (S.stage === "door" || (!focused && ptr.moved > 3 && S.stage === "home") ? pace.away : busy ? pace.busy : S.asleep ? (ptr.moved > 120 ? pace.rest : pace.nap) : pace.calm);
  if (resized) { resized = false; resize(); } else if (!pace.on || ms < want - 5) return;
  last = now; advance(Math.min(ms / 1000, 0.13)); renderer.render(scene, camera); tune(Math.min(ms, 300), want);
});
// 가려진 채로 두 몸을 한 번 그려 둔다. 그래야 불렀을 때 멈칫하지 않는다
tune(0, 33); comeIn(); gait.g = gait.end * 0.6; furU.uFade.value = 0.5; applyPose(0.02, 0); renderer.render(scene, camera); settle(); applyPose(0.02, 0); walkFur.visible = walkSrc.visible = false; model.visible = false; seat.value = 0;
advance(0.05); document.body.classList.add("ready"); setTimeout(() => $("#load").remove(), 600); setTimeout(prepare, 700);
window.__cat = { S, ch, ptr, view, tail, arms, wand, churu, quality, pace, audio, advance, tune, draw: () => renderer.render(scene, camera), setTool, setNight, pick, nosePos, tagPos, mouthPos, headPos, camera, renderer, scene, act, gait, door, props, bones, model, brush, comb3, gr, sleek, groomAll, snag, furU }; // 점검용
})().catch((e) => { console.error(e); const p = document.querySelector("#load"); if (p) p.textContent = "고양이를 불러오지 못했어요. 새로고침해 주세요."; const d = document.querySelector("#door"); if (d) d.remove(); });
