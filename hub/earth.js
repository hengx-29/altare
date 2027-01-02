import { bindEarthDrag, multiplyRotation, rotationMatrix } from './earth-controls.js';

// 深空冷蓝：本地日景、夜景和云层映射到同一球面；太阳固定，拖动改变球体姿态。
const vertexSource = `
attribute vec2 position;
varying vec2 point;
void main() { point = position; gl_Position = vec4(position, 0.0, 1.0); }`;
const fragmentSource = `
precision mediump float;
varying vec2 point;
uniform sampler2D surface;
uniform sampler2D clouds;
uniform sampler2D nightlights;
uniform mat3 orientation;
uniform float cloudDrift;
const float PI = 3.14159265359;
void main() {
  float radius = length(point);
  vec3 sun = normalize(vec3(-0.82, 0.28, 0.42));
  if (radius > 0.91) {
    float sunward = max(dot(normalize(vec3(point, 0.0)), sun), 0.0);
    float halo = exp(-(radius - 0.91) * 95.0) * (0.07 + sunward * 0.55);
    gl_FragColor = vec4(0.05, 0.46, 0.85, halo);
    return;
  }
  vec2 p = point / 0.91;
  float z = sqrt(max(0.0, 1.0 - dot(p, p)));
  vec3 normal = vec3(p, z);
  vec3 tilted = orientation * normal;
  vec2 uv = vec2(fract(0.5 + atan(tilted.x, tilted.z) / (2.0 * PI)),
                 0.5 - asin(clamp(tilted.y, -1.0, 1.0)) / PI);
  vec3 albedo = texture2D(surface, uv).rgb;
  // 海洋单独调色，保留陆地与云层细节。
  float ocean = smoothstep(0.015, 0.065, albedo.b - max(albedo.r, albedo.g));
  albedo = mix(albedo, vec3(0.015, 0.15, 0.44), ocean * 0.8);
  vec2 cloudUV = vec2(fract(uv.x + cloudDrift), uv.y);
  float cloud = texture2D(clouds, cloudUV).a;
  float shadow = texture2D(clouds, cloudUV + vec2(0.002, -0.001)).a * (1.0 - cloud);
  float light = dot(normal, sun);
  vec3 linearSurface = pow(albedo, vec3(2.2)) * (1.0 - shadow * 0.2);
  linearSurface = mix(linearSurface, vec3(0.82, 0.87, 0.93), cloud * 0.7);
  float daylight = smoothstep(-0.06, 0.14, light);
  vec3 color = linearSurface * (0.006 + max(light, 0.0) * 1.25) * daylight;
  vec3 night = texture2D(nightlights, uv).rgb;
  float city = smoothstep(0.16, 0.7, max(night.r, max(night.g, night.b)));
  color += vec3(1.0, 0.64, 0.28) * city * (1.0 - smoothstep(-0.18, 0.1, light)) * (1.0 - cloud * 0.72) * 1.3;
  float rim = pow(1.0 - z, 3.0) * (0.25 + 0.75 * max(light, 0.0));
  color += vec3(0.008, 0.2, 0.65) * rim * 0.8;
  color += vec3(0.015, 0.16, 0.7) * 0.002 * daylight * (0.3 + pow(1.0 - z, 2.0));
  gl_FragColor = vec4(pow(max(color, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}`;

export function initEarth(canvas) {
  const fallback = undefined;
  if (!canvas) return fallback;
  let gl;
  try { gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: false, depth: false }); }
  catch { return fallback; }
  if (!gl) return fallback;
  const shaders = [];
  let program, buffer, texture, cloudTexture, nightTexture;
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error('地球着色器不可用');
    }
    program = gl.createProgram();
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('地球渲染器不可用');
    gl.useProgram(program);
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, 'surface'), 0);
    cloudTexture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, cloudTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.uniform1i(gl.getUniformLocation(program, 'clouds'), 1);
    nightTexture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, nightTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0]));
    gl.uniform1i(gl.getUniformLocation(program, 'nightlights'), 2);
    gl.activeTexture(gl.TEXTURE0);
  } catch {
    if (nightTexture) gl.deleteTexture(nightTexture);
    if (cloudTexture) gl.deleteTexture(cloudTexture);
    if (texture) gl.deleteTexture(texture);
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
    for (const shader of shaders) gl.deleteShader(shader);
    return fallback;
  }
  for (const shader of shaders) gl.deleteShader(shader);

  const orientation = gl.getUniformLocation(program, 'orientation');
  const cloudOffset = gl.getUniformLocation(program, 'cloudDrift');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const forced = matchMedia('(forced-colors: active)');
  let ready = false, lost = false, dragging = false, frame = 0, last = null, cloudDrift = 0;
  let attitude = multiplyRotation([0, Math.sin(1.45), 0, Math.cos(1.45)], [0, 0, Math.sin(-0.105), Math.cos(-0.105)]);
  const moving = () => ready && !lost && !dragging && !document.hidden && !reduced.matches && !forced.matches;
  function draw() {
    if (!ready || lost) return;
    const edge = Math.min(1400, Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 1.5)));
    if (edge < 1) return;
    if (canvas.width !== edge || canvas.height !== edge) canvas.width = canvas.height = edge;
    gl.viewport(0, 0, edge, edge);
    gl.uniformMatrix3fv(orientation, false, rotationMatrix(attitude));
    gl.uniform1f(cloudOffset, cloudDrift);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
  function tick(time) {
    frame = 0;
    if (!moving()) { last = null; return; }
    if (last === null) last = time;
    if (time - last >= 1000 / 30) {
      const elapsed = Math.min(time - last, 100);
      const step = elapsed * Math.PI / 240000;
      attitude = multiplyRotation([0, Math.sin(step), 0, Math.cos(step)], attitude);
      cloudDrift = (cloudDrift + elapsed / 9600000) % 1;
      last = time;
      draw();
    }
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    last = null;
    if (moving()) frame = requestAnimationFrame(tick);
  }
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  bindEarthDrag(canvas, {
    getRotation: () => attitude,
    setRotation(value) { attitude = value; draw(); },
    onDragging(value) { dragging = value; sync(); },
  });
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', sync);
  forced.addEventListener('change', sync);
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    canvas.parentElement.classList.remove('earth-ready');
    sync();
  });
  const image = new Image();
  const cloudImage = new Image();
  const nightImage = new Image();
  nightImage.onload = () => {
    if (lost) return;
    try {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, nightTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, nightImage);
      gl.activeTexture(gl.TEXTURE0);
      draw();
    } catch { gl.activeTexture(gl.TEXTURE0); }
  };
  cloudImage.onload = () => {
    if (lost) return;
    try {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, cloudTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cloudImage);
      gl.activeTexture(gl.TEXTURE0);
      draw();
    } catch { gl.activeTexture(gl.TEXTURE0); }
  };
  image.onload = () => {
    if (lost) return;
    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
      ready = true;
      draw();
      canvas.parentElement.classList.add('earth-ready');
      sync();
    } catch { /* 图形驱动异常时保留静态纹理背景。 */ }
  };
  image.src = '/_altare/earth-blue-marble.jpg';
  cloudImage.src = '/_altare/earth-clouds.png';
  nightImage.src = '/_altare/earth-nightlights.png';
}
