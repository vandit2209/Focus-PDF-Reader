import { curlShape, curlPoint, projectPaper } from './paper-curl.js';

const VERTEX = `
attribute vec2 a_uv;
uniform vec2 u_page;
uniform vec2 u_surface;
uniform vec4 u_shape;
uniform float u_progress;
uniform float u_spine;
uniform float u_padding;
varying mediump vec2 v_uv;
varying mediump vec3 v_normal;
void main() {
  vec2 point = vec2(a_uv.x * u_page.x, (a_uv.y - .5) * u_page.y);
  float radius = u_shape.x;
  float distance = dot(point, u_shape.zw) - u_shape.y;
  float angle = 0.;
  float z = 0.;
  if (u_progress >= 1.) { point.x = -point.x; angle = 3.14159265; }
  else if (u_progress > 0. && distance > 0.) {
    angle = min(3.14159265, distance / max(radius, .0001));
    float along = radius * sin(angle) - max(0., distance - 3.14159265 * radius);
    point += (along - distance) * u_shape.zw;
    z = radius * (1. - cos(angle));
  }
  v_normal = vec3(-sin(angle) * u_shape.zw, cos(angle));
  float perspective = u_page.x * 5. / (u_page.x * 5. - z);
  vec2 screen = point * perspective + vec2(u_spine, u_page.y * .5) + u_padding;
  vec2 clip = screen / u_surface * 2. - 1.;
  gl_Position = vec4(clip.x, -clip.y, -z / u_page.x, 1.);
  v_uv = a_uv;
}`;
const FRAGMENT = `
precision mediump float;
uniform sampler2D u_front;
uniform sampler2D u_back;
varying mediump vec2 v_uv;
varying mediump vec3 v_normal;
void main() {
  vec3 normal = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 color = gl_FrontFacing ? texture2D(u_front, v_uv).rgb : texture2D(u_back, vec2(1. - v_uv.x, v_uv.y)).rgb;
  vec3 light = normalize(vec3(-.35, -.25, 1.));
  float diffuse = max(0., dot(normal, light));
  float shade = .68 + .34 * diffuse;
  float rim = pow(max(0., dot(normal, normalize(vec3(.65, -.1, 1.)))), 18.) * .045;
  gl_FragColor = vec4(color * min(1.02, shade) + rim, 1.);
}`;

/** Rasterize the original PDF and its visible annotations once per leaf.
 * Text stays at PDF rendering resolution throughout the deformation.
 */
function snapshot(page, width, height, ratio, alignRight = false) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * ratio));
  canvas.height = Math.max(1, Math.ceil(height * ratio));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fffefb';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!page?.canvas?.width) return canvas;
  ctx.scale(ratio, ratio);
  const pageWidth = page.width * page.scale, pageHeight = page.height * page.scale;
  if (alignRight) ctx.translate(width - pageWidth, 0);
  ctx.drawImage(page.canvas, 0, 0, pageWidth, pageHeight);
  for (const mark of page.marks?.children || []) {
    const style = getComputedStyle(mark);
    const x = parseFloat(mark.style.left) / 100 * pageWidth;
    const y = parseFloat(mark.style.top) / 100 * pageHeight;
    const w = parseFloat(mark.style.width) / 100 * pageWidth;
    const h = parseFloat(mark.style.height) / 100 * pageHeight;
    ctx.globalAlpha = Number(style.opacity);
    ctx.globalCompositeOperation = 'multiply';
    if (mark.classList.contains('underline')) {
      ctx.fillStyle = style.borderBottomColor;
      ctx.fillRect(x, y + h - 2 * page.scale, w, 2 * page.scale);
    } else {
      ctx.fillStyle = style.backgroundColor;
      ctx.fillRect(x, y, w, h);
    }
  }
  return canvas;
}
function grid(columns, rows) {
  const vertices = [], indices = [];
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= columns; x++) vertices.push(x / columns, y / rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const a = y * (columns + 1) + x, b = a + columns + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}
function webGLRenderer(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return null;
  const shaders = [], buffers = [];
  const program = gl.createProgram();
  let textures = [];
  function dispose() {
    textures.forEach(t => gl.deleteTexture(t)); textures = [];
    buffers.forEach(b => gl.deleteBuffer(b));
    shaders.forEach(s => gl.deleteShader(s));
    gl.deleteProgram(program);
  }
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader); shaders.push(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const mesh = grid(112, 28);
    const vertexBuffer = gl.createBuffer(); buffers.push(vertexBuffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer); gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    const uv = gl.getAttribLocation(program, 'a_uv');
    gl.enableVertexAttribArray(uv); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
    const indexBuffer = gl.createBuffer(); buffers.push(indexBuffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    const uniforms = Object.fromEntries(['page', 'surface', 'shape', 'progress', 'spine', 'padding', 'front', 'back']
      .map(name => [name, gl.getUniformLocation(program, `u_${name}`)]));
    gl.uniform1i(uniforms.front, 0); gl.uniform1i(uniforms.back, 1);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    return {
      kind: 'webgl',
      setPages(front, back) {
        textures.forEach(t => gl.deleteTexture(t));
        textures = [front, back].map((image, i) => {
          const texture = gl.createTexture();
          gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
          return texture;
        });
      },
      draw({ width, height, surfaceWidth, surfaceHeight, spine, padding, shape }) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform2f(uniforms.page, width, height);
        gl.uniform2f(uniforms.surface, surfaceWidth, surfaceHeight);
        gl.uniform4f(uniforms.shape, shape.radius, shape.fold, shape.nx, shape.ny);
        gl.uniform1f(uniforms.progress, shape.progress);
        gl.uniform1f(uniforms.spine, spine); gl.uniform1f(uniforms.padding, padding);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
      },
      clear() { textures.forEach(t => gl.deleteTexture(t)); textures = []; },
      dispose,
    };
  } catch (error) {
    console.warn("Paper curl GPU fallback:", error.message);
    dispose();
    return null;
  }
}

// The software path uses the same curved surface when GPU rendering is unavailable.
// A lower mesh density limits CPU work while retaining a genuinely curved sheet.
function canvasRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const mesh = grid(48, 12);
  let images;
  function triangle(image, uv, points, shade) {
    const [a, b, c] = points, [ta, tb, tc] = uv;
    const ax = tb.x - ta.x, ay = tb.y - ta.y, bx = tc.x - ta.x, by = tc.y - ta.y;
    const det = ax * by - ay * bx;
    if (Math.abs(det) < .0001) return;
    const m11 = ((b.x - a.x) * by - (c.x - a.x) * ay) / det;
    const m12 = ((b.y - a.y) * by - (c.y - a.y) * ay) / det;
    const m21 = ((c.x - a.x) * ax - (b.x - a.x) * bx) / det;
    const m22 = ((c.y - a.y) * ax - (b.y - a.y) * bx) / det;
    ctx.save(); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.closePath(); ctx.clip();
    ctx.transform(m11, m12, m21, m22, a.x - m11 * ta.x - m21 * ta.y, a.y - m12 * ta.x - m22 * ta.y);
    ctx.drawImage(image, 0, 0);
    ctx.fillStyle = `rgba(25, 19, 10, ${shade})`; ctx.fillRect(0, 0, image.width, image.height);
    ctx.restore();
  }
  return {
    kind: 'canvas',
    setPages(front, back) { images = [front, back]; },
    draw({ width, height, surfaceWidth, surfaceHeight, spine, padding, shape }) {
      ctx.setTransform(canvas.width / surfaceWidth, 0, 0, canvas.height / surfaceHeight, 0, 0);
      ctx.clearRect(0, 0, surfaceWidth, surfaceHeight);
      const points = [];
      for (let i = 0; i < mesh.vertices.length; i += 2) {
        const u = mesh.vertices[i], v = mesh.vertices[i + 1];
        const point = curlPoint(u, v, width, height, shape);
        points.push({ ...point, screen: projectPaper(point, width, height, spine, padding), u, v });
      }
      const triangles = [];
      for (let i = 0; i < mesh.indices.length; i += 3) {
        const tri = [points[mesh.indices[i]], points[mesh.indices[i + 1]], points[mesh.indices[i + 2]]];
        triangles.push({ tri, z: tri.reduce((sum, p) => sum + p.z, 0) });
      }
      for (const { tri } of triangles.sort((a, b) => a.z - b.z)) {
        const back = tri.reduce((sum, p) => sum + p.nz, 0) < 0;
        const image = images[back ? 1 : 0];
        const normal = tri.reduce((sum, p) => sum + Math.abs(p.nz), 0) / 3;
        triangle(image, tri.map(p => ({ x: (back ? 1 - p.u : p.u) * image.width, y: p.v * image.height })), tri.map(p => p.screen), (1 - normal) * .24);
      }
    },
    clear() { images = null; },
    dispose() { images = null; },
  };
}

// One blurred silhouette avoids the banded shadows produced by stacked copies.
function drawShadow(canvas, geometry) {
  const { width, height, surfaceWidth, surfaceHeight, spine, padding, shape } = geometry;
  const ctx = canvas.getContext('2d'), ratio = canvas.width / surfaceWidth;
  ctx.setTransform(ratio, 0, 0, canvas.height / surfaceHeight, 0, 0);
  ctx.clearRect(0, 0, surfaceWidth, surfaceHeight);
  if (shape.progress <= 0 || shape.progress >= 1) return;
  const outline = [0, 1, 2, 3].flatMap(edge => Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    const p = curlPoint(edge === 0 ? t : edge === 1 ? 1 : edge === 2 ? 1 - t : 0,
      edge === 0 ? 0 : edge === 1 ? t : edge === 2 ? 1 : 1 - t, width, height, shape);
    return { x: spine + padding + p.x + p.z * .24, y: padding + p.y + p.z * .16 };
  })).sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const half = points => {
    const hull = [];
    for (const point of points) {
      while (hull.length > 1 && cross(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
      hull.push(point);
    }
    hull.pop(); return hull;
  };
  const hull = [...half(outline), ...half(outline.slice().reverse())];
  ctx.save();
  const opacity = Math.sin(shape.progress * Math.PI) * .2;
  ctx.fillStyle = `rgba(29, 25, 19, ${opacity})`;
  ctx.filter = `blur(${width * .014 * ratio}px)`;
  ctx.beginPath(); hull.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y));
  ctx.closePath(); ctx.fill(); ctx.restore();
}

/** Pointer-driven paper curl, shared by single-sided leaves and printed spreads.
 * One reusable render context, two temporary textures, and no animation loop while
 * held still. clear() resolves a pending settle when a document is replaced.
 */
export function createBookTurn(container, reducedMotion) {
  let turn = null, renderer = null, canvas = null;
  function clear() {
    if (!turn) return;
    cancelAnimationFrame(turn.frame);
    turn.sheet.remove();
    renderer?.clear();
    if (canvas) canvas.width = canvas.height = 1;
    turn.front.width = turn.back.width = turn.shadow.width = 0;
    turn.resolve?.();
    turn = null;
    container.classList.remove('is-turning');
  }
  function prepare(from, to, backwards = false, options = {}) {
    clear();
    if (reducedMotion()) return;
    const source = backwards ? to : from;
    const width = options.width || source.width * source.scale;
    const height = options.height || source.height * source.scale;
    const spine = parseFloat(getComputedStyle(container).getPropertyValue('--spine-x')) || (innerWidth < 900 ? 16 : width);
    const padding = Math.ceil(width * .09);
    const surfaceWidth = Math.max(container.clientWidth, spine + width) + padding * 2;
    const surfaceHeight = height + padding * 2;
    const ratio = Math.min(devicePixelRatio || 1, 2, 4096 / Math.max(surfaceWidth, surfaceHeight));
    if (!renderer) {
      canvas = document.createElement('canvas');
      renderer = webGLRenderer(canvas);
      if (!renderer) { canvas = document.createElement('canvas'); renderer = canvasRenderer(canvas); }
      // Lost contexts invalidate every GPU object; rebuild on the next turn.
      // https://wikis.khronos.org/webgl/HandlingContextLost
      canvas.addEventListener('webglcontextlost', e => {
        e.preventDefault(); clear(); renderer?.dispose(); renderer = null; canvas = null;
      });
    }
    canvas.width = Math.ceil(surfaceWidth * ratio); canvas.height = Math.ceil(surfaceHeight * ratio);
    Object.assign(canvas.style, { width: `${surfaceWidth}px`, height: `${surfaceHeight}px` });
    const sheet = document.createElement('div');
    sheet.className = 'turn-sheet'; sheet.setAttribute('aria-hidden', 'true');
    sheet.dataset.renderer = renderer.kind;
    Object.assign(sheet.style, { left: `${-padding}px`, top: `${-padding}px`, width: `${surfaceWidth}px`, height: `${surfaceHeight}px` });
    const shadow = document.createElement('canvas');
    shadow.className = 'turn-shadow';
    shadow.width = canvas.width; shadow.height = canvas.height;
    Object.assign(shadow.style, { width: `${surfaceWidth}px`, height: `${surfaceHeight}px` });
    sheet.append(shadow, canvas);
    // This semantic marker also makes a printed/blank reverse easy to verify.
    const backMarker = document.createElement('span'); backMarker.className = 'turn-back';
    backMarker.dataset.page = options.backPage ? String(options.backPage.number) : 'blank';
    backMarker.hidden = true; sheet.append(backMarker);
    const textureRatio = Math.min(2, Math.max(devicePixelRatio || 1, 1.5), 2048 / Math.max(width, height));
    const front = snapshot(source, width, height, textureRatio);
    const back = snapshot(options.backPage, width, height, textureRatio, true);
    renderer.setPages(front, back);
    turn = { sheet, shadow, front, back, width, height, spine, padding, surfaceWidth, surfaceHeight,
      backwards, progress: 0, originY: options.originY ?? (options.corner === 'top' ? .12 : .88), frame: 0 };
    container.append(sheet); container.classList.add('is-turning');
    seek(0);
  }
  function seek(progress, options = {}) {
    if (!turn) return;
    turn.progress = Math.max(0, Math.min(1, progress));
    if (Number.isFinite(options.y)) turn.originY = Math.max(0, Math.min(1, options.y));
    const physicalProgress = turn.backwards ? 1 - turn.progress : turn.progress;
    const shape = curlShape(physicalProgress, turn.width, turn.height, turn.originY);
    turn.sheet.dataset.progress = turn.progress.toFixed(4);
    turn.sheet.dataset.curlRadius = shape.radius.toFixed(2);
    drawShadow(turn.shadow, { ...turn, shape });
    renderer.draw({ ...turn, shape });
  }
  async function finish(commit = true) {
    if (!turn) return;
    const current = turn, start = current.progress, end = commit ? 1 : 0;
    const distance = Math.abs(end - start);
    const duration = reducedMotion() ? 0 : 280 + distance * 820;
    await new Promise(resolve => {
      current.resolve = resolve;
      let started;
      function tick(now) {
        if (turn !== current) { resolve(); return; }
        started ??= now;
        const t = duration ? Math.min(1, (now - started) / duration) : 1;
        // Smooth acceleration, soft landing, no spring overshoot through the book.
        const eased = t * t * t * (10 + t * (-15 + t * 6));
        seek(start + (end - start) * eased);
        if (t < 1) current.frame = requestAnimationFrame(tick);
        else resolve();
      }
      current.frame = requestAnimationFrame(tick);
    });
    if (turn === current) clear();
  }
  return { prepare, seek, finish, clear };
}
