// React Bits Orb, DavidHDev/react-bits. WebGL2 port for Hermes.
const VERTEX=`#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;
const FRAGMENT=`#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uRotation;
uniform vec2 uReach;
uniform float uNear;
uniform float uAwake;
uniform vec3 uBackground;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform float uScale;
uniform float uWobble;
uniform float uGlow;
uniform float uBleed;
uniform float uHighlight;
uniform float uSwirl;
uniform float uOrbit;
uniform vec2 uEcho;
uniform float uReveal;
uniform float uOpacity;
uniform float uTrail;
uniform vec2 uTilt;
uniform float uWavePhase;
uniform float uWaveHeight;
uniform float uDesaturate;
out vec4 outColor;

vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yxz + 19.19);
  return -1.0 + 2.0 * fract(vec3(p3.x + p3.y, p3.x + p3.z, p3.y + p3.z) * p3.zyx);
}

float snoise3(vec3 p) {
  const float K1 = 0.333333333;
  const float K2 = 0.166666667;
  vec3 i = floor(p + (p.x + p.y + p.z) * K1);
  vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
  vec3 e = step(vec3(0.0), d0 - d0.yzx);
  vec3 i1 = e * (1.0 - e.zxy);
  vec3 i2 = 1.0 - e.zxy * (1.0 - e);
  vec3 d1 = d0 - (i1 - K2);
  vec3 d2 = d0 - (i2 - K1);
  vec3 d3 = d0 - 0.5;
  vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
  vec4 n = h * h * h * h * vec4(dot(d0, hash33(i)), dot(d1, hash33(i + i1)), dot(d2, hash33(i + i2)), dot(d3, hash33(i + 1.0)));
  return dot(vec4(31.316), n);
}

float light1(float intensity, float attenuation, float dist) {
  return intensity / (1.0 + dist * attenuation);
}

float light2(float intensity, float attenuation, float dist) {
  return intensity / (1.0 + dist * dist * attenuation);
}

vec4 draw(vec2 uv) {
  float rawLen = length(uv);
  vec2 dir = rawLen > 0.0001 ? uv / rawLen : vec2(1.0, 0.0);
  float reachAmount = length(uReach);
  vec2 reachDir = reachAmount > 0.00001 ? uReach / reachAmount : vec2(1.0, 0.0);
  float facing = exp((dot(dir, reachDir) - 1.0) * 3.2);
  float len = max(rawLen - reachAmount * facing * smoothstep(0.25, 0.65, rawLen), 0.0);
  uv = dir * len;
  float ang = atan(dir.y, dir.x);
  float invLen = len > 0.0 ? 1.0 / len : 0.0;
  float near = facing * uNear;
  float bgLuminance = dot(uBackground, vec3(0.299, 0.587, 0.114));

  float n0 = snoise3(vec3(uv * 0.65, uTime * 0.5)) * 0.5 + 0.5;
  float r0 = mix(0.8 - 0.04 * uWobble, 0.8 + 0.04 * uWobble, n0);
  float d0 = distance(uv, (r0 * invLen) * uv);
  float v0 = light1(1.0, 10.0 / uGlow, d0);
  v0 *= smoothstep(r0 * 1.05, r0, len);
  float reach = max(uBleed, 0.04);
  float innerFade = smoothstep(r0 * (1.0 - 0.2 * reach), r0 * (1.0 - 0.05 * reach), len);
  v0 *= mix(innerFade, 1.0, bgLuminance * 0.7 * min(uBleed, 1.0));
  float body = smoothstep(0.8 - 0.2 * reach, 0.8, len);
  float cl = cos(ang + uSwirl) * 0.5 + 0.5;

  vec2 pos = vec2(cos(uOrbit), sin(uOrbit)) * r0;
  float d = distance(uv, pos);
  vec2 head = vec2(cos(uOrbit), sin(uOrbit));
  float lag = atan(head.x * dir.y - head.y * dir.x, dot(dir, head));
  float trail = uTrail > 0.0 ? smoothstep(0.0, 0.35, lag) * exp(-max(lag, 0.0) * 2.6 / uTrail) : 0.0;
  float v1 = (light2(1.5, 5.0, d) + trail * 0.6) * uHighlight;
  v1 *= light1(1.0, 50.0, d0);
  float band = v0 * smoothstep(1.0, mix(0.6, 1.0, n0 * 0.5), len) * body;
  float heat = pow(clamp(band / 0.82, 0.0, 1.0), 3.0);
  float bloom = light2(1.0, 160.0 / uGlow, max(len - r0, 0.0)) * smoothstep(0.4, 0.0, len - r0) * step(r0, len);

  float v2 = smoothstep(1.0, mix(0.6, 1.0, n0 * 0.5), len);
  float v3 = body;

  vec3 colBase = mix(uColor1, uColor2, cl);
  float fadeAmount = mix(1.0, 0.1, bgLuminance);

  float echoD = abs(len - r0 - uEcho.x);
  float echo = light1(1.0, 60.0, echoD) * smoothstep(0.12, 0.0, echoD) * uEcho.y;

  vec3 darkCol = mix(uColor3, colBase, v0);
  darkCol = (darkCol + v1) * v2 * v3 * (1.0 + uAwake + near * 0.35) + mix(colBase, vec3(1.0), 0.25) * heat * (0.28 + near * 0.3);
  darkCol = clamp(darkCol + colBase * (bloom * 0.1 + echo), 0.0, 1.0);

  vec3 lightCol = (colBase + v1) * mix(1.0, v2 * v3, fadeAmount);
  lightCol = mix(uBackground, lightCol, clamp(v0 + echo, 0.0, 1.0));
  lightCol = mix(lightCol, colBase, clamp(v0, 0.0, 1.0) * clamp(near * 0.4 + uAwake, 0.0, 0.6));
  lightCol = clamp(mix(lightCol, vec3(1.0), clamp(v1 * 0.35, 0.0, 0.6)), 0.0, 1.0);

  vec3 finalCol = mix(darkCol, lightCol, bgLuminance);
  float alpha = max(max(finalCol.r, finalCol.g), finalCol.b);
  return vec4(finalCol / (alpha + 1e-5), alpha);
}

vec2 toPlane(vec2 p, out float hit) {
  float cx = cos(uTilt.x);
  float sx = sin(uTilt.x);
  float cy = cos(uTilt.y);
  float sy = sin(uTilt.y);
  vec3 ex = vec3(cy, 0.0, -sy);
  vec3 ey = vec3(sy * sx, cx, cy * sx);
  vec3 normal = vec3(sy * cx, -sx, cy * cx);
  vec3 origin = vec3(0.0, 0.0, 3.2);
  vec3 ray = vec3(p, -3.2);
  float denom = dot(normal, ray);
  float t = -dot(normal, origin) / (abs(denom) > 0.00001 ? denom : -0.00001);
  hit = t > 0.0 ? 1.0 : 0.0;
  vec3 q = origin + ray * t;
  return vec2(dot(q, ex), dot(q, ey));
}

// Siri Wave by aaaa-zhen (MIT), https://github.com/aaaa-zhen/siri-glsl.
vec3 siriWave(vec2 point) {
  float x = point.x;
  float y = point.y;
  float envelope = pow(max(0.0, cos(x * 1.745)), 2.0) * (1.0 - smoothstep(0.78, 0.90, abs(x)));
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 9; i++) {
    float layer = float(i);
    float phase = uWavePhase + layer * 0.54;
    float carrier = sin(x * (7.1 + layer * 0.42) - phase);
    float ripple = 0.35 * sin(x * 13.3 + 2.0 * phase + layer);
    float amplitude = uWaveHeight * (0.65 + 0.35 * cos(phase + x * 2.4));
    float distance = abs(y - envelope * amplitude * (carrier + ripple));
    float core = exp(-distance * (55.0 + layer * 3.0));
    float halo = exp(-distance * 14.0);
    vec3 tint = mix(uColor1, uColor2, layer / 8.0);
    glow += tint * envelope * (core * 0.42 + halo * 0.12);
  }
  return glow;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - uResolution * 0.5) / min(uResolution.x, uResolution.y) * 2.0;
  vec2 wavePoint = uv;
  uv *= uScale;
  float hit = 1.0;
  if (abs(uTilt.x) + abs(uTilt.y) > 0.0001) uv = toPlane(uv, hit);

  float s = sin(uRotation);
  float c = cos(uRotation);
  uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);

  vec4 col = draw(uv);
  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  float alpha = clamp(col.a * hit * uReveal * uOpacity + dither, 0.0, 1.0);
  vec3 ink = col.rgb * alpha * alpha;
  vec3 wave = siriWave(wavePoint) * (1.0 + uAwake * 0.7);
  float extra = max(wave.r, max(wave.g, wave.b));
  ink = clamp(ink + wave, 0.0, 1.0);
  ink = mix(ink, vec3(dot(ink, vec3(0.299, 0.587, 0.114))), uDesaturate);
  outColor = vec4(ink, max(alpha, clamp(extra, 0.0, 1.0)));
}`;

const orbPalettes = {
  safure: { colors: ['#0093DD', '#22d3ee', '#0b2a6b'] },
  ecovalley: { colors: ['#7CB342', '#14b8a6', '#0f3d1e'] },
  a2z: { colors: ['#477ff1', '#38bdf8', '#102c64'] },
  ea: { colors: ['#92aecb', '#22d3ee', '#1e293b'] }
};
const orbMoods = {
  idle: { speed: .24, awake: .12, height: .28 },
  working: { speed: .81, awake: .42, height: .34 },
  waiting: { speed: .32, awake: .16, height: .24 },
};
const orbTurn = Math.PI * 2;

type Mood = keyof typeof orbMoods
function orbFrame(seconds: number, mood: Mood) {
  const phase = (seconds % 3) / 3 * orbTurn;
  const style = orbMoods[mood];
  const pulse = mood === 'waiting' ? .5 - .5 * Math.cos(phase) : 0;
  return { phase, pulse, awake: style.awake + .14 * pulse, height: style.height + .045 * pulse };
}

function createOrbRenderer(size: number) {
  const surface = document.createElement('canvas');
  surface.width = surface.height = size;
  const gl = surface.getContext('webgl2', { alpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || '');
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.bindAttribLocation(program, 0, 'aPosition');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || '');
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const uniforms = new Map();
  function uniform(name: string) {
    if (!uniforms.has(name)) uniforms.set(name, gl!.getUniformLocation(program, name));
    return uniforms.get(name);
  }
  const scalar = (name: string, value: number) => gl.uniform1f(uniform(name), value);
  const pair = (name: string, x: number, y: number) => gl.uniform2f(uniform(name), x, y);
  const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const palettes = Object.fromEntries(Object.entries(orbPalettes).map(([key, palette]) => [key, palette.colors.map(rgb)]));
  for (const [name, value] of Object.entries({
    Scale: .97, Wobble: 1, Glow: 1.4, Bleed: 1, Highlight: .78, Reveal: 1, Opacity: 1, Trail: 1
  })) scalar('u' + name, value);
  pair('uResolution', size, size);

  return {
    draw(ctx: CanvasRenderingContext2D, key: string, seconds: number, mood: Mood) {
      if (gl.isContextLost()) return false;
      const { phase, pulse, awake, height } = orbFrame(seconds * orbMoods[mood].speed, mood);
      scalar('uTime', 2 + .65 * Math.sin(phase));
      scalar('uSwirl', phase + .5);
      scalar('uOrbit', -phase + .8);
      scalar('uAwake', awake);
      scalar('uWavePhase', phase);
      scalar('uWaveHeight', height);
      scalar('uDesaturate', 0);
      pair('uEcho', .04 + .10 * pulse, .31 * pulse);
      for (const [index, color] of palettes[key].entries()) gl.uniform3fv(uniform('uColor' + (index + 1)), color);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(surface, 0, 0, size, size);
      return true;
    },
  };
}

const size = 64
const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
const live = new Map<HTMLImageElement,{ctx:CanvasRenderingContext2D,key:string,mood:Mood}>()
const marks = new Map<string,HTMLCanvasElement>()
let renderer: ReturnType<typeof createOrbRenderer> | undefined
let frame = 0, last = 0

// Extract the white logo once, leaving the moving colour visible behind it.
function mark(img: HTMLImageElement,key: string) {
  if (!marks.has(key)) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img,0,0,size,size)
    const pixels = ctx.getImageData(16,18,32,28)
    const data = pixels.data
    for (let i=0;i<data.length;i+=4) data[i+3] = (Math.min(data[i],data[i+1],data[i+2])-80)*1.6
    ctx.clearRect(0,0,size,size)
    ctx.putImageData(pixels,16,18)
    marks.set(key,canvas)
  }
  return marks.get(key)!
}
function schedule() {
  if (frame || !live.size || document.hidden || motion.matches || renderer === null) return
  frame = requestAnimationFrame(tick)
}
function tick(now: number) {
  frame = 0
  if (now-last < 1000/30-0.1) return schedule()
  last = now
  try {
    renderer ??= createOrbRenderer(size)
    for (const [img,{ctx,key,mood}] of live) {
      if (!img.isConnected) { live.delete(img); continue }
      if (!img.naturalWidth || img.parentElement?.hidden) continue
      if (!renderer?.draw(ctx,key,now/1000,mood)) throw Error()
      if (key !== 'ea') ctx.drawImage(mark(img,key),0,0)
      if (!img.hidden) {
        if (img.parentElement?.classList.contains('contact')) img.parentElement.append(ctx.canvas)
        else img.after(ctx.canvas)
        img.hidden = true
      }
    }
  } catch {
    renderer = null
    pause()
  }
  schedule()
}
function pause() {
  cancelAnimationFrame(frame)
  frame = 0
  for (const [img,{ctx}] of live) { img.hidden = false; ctx.canvas.remove() }
  schedule()
}
if (motion) {
  document.addEventListener('visibilitychange',pause)
  motion.addEventListener('change',pause)
}
export function animate(node: Element, mood?: Mood) {
  if (!motion || !(node instanceof HTMLImageElement)) return
  const entry = live.get(node)
  if (entry && !mood) {
    entry.ctx.canvas.remove()
    node.hidden = false
    live.delete(node)
  } else if (entry && mood) entry.mood = mood
  else if (mood && renderer !== null) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    canvas.className = 'orb'
    const ctx = canvas.getContext('2d')
    if (ctx) live.set(node,{ctx,key:node.src.split('orb-').pop()!.split('.')[0],mood})
    schedule()
  }
}
