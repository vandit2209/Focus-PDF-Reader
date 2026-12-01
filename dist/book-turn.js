import { curlShape, curlPoint, projectPaper } from './paper-curl.js';

const VERTEX = `
attribute vec2 a_uv;
uniform vec2 u_page;
uniform vec2 u_surface;
uniform vec4 u_shape;
uniform float u_progress;
uniform vec2 u_origin;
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
  vec2 screen = point * perspective + vec2(0., u_page.y * .5) + u_origin;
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
  // Normalized so paper that is still flat matches the resting page exactly.
  float shade = .68 + .34 * diffuse + .0077;
  float rim = max(0., pow(max(0., dot(normal, normalize(vec3(.65, -.1, 1.)))), 18.) * .045 - .0019);
  gl_FragColor = vec4(color * min(1., shade) + rim, 1.);
}`;

const MAX_SURFACE_PIXELS = 40e6;
/** Rasterize the original PDF and its visible annotations once per leaf.
 * Text stays at PDF rendering resolution throughout the deformation.
 */
function snapshot(page, width, height, ratio, alignRight = false) {
  const canvas = document.createElement('canvas');
  const blank = !page?.canvas?.width;
  canvas.width = blank ? 4 : Math.max(1, Math.round(width * ratio));
  canvas.height = blank ? 4 : Math.max(1, Math.round(height * ratio));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (blank) return canvas;
  const pageWidth = page.width * page.scale, pageHeight = page.height * page.scale;
  const left = alignRight ? Math.round((width - pageWidth) * ratio) : 0;
  // Whole-pixel placement: when densities agree this copies texels verbatim.
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(page.canvas, left, 0, Math.round(pageWidth * ratio), Math.round(pageHeight * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, left, 0);
  for (const mark of [...(page.marks?.children || []), ...(page.flags?.children || [])]) {
    const style = getComputedStyle(mark);
    const x = parseFloat(mark.style.left) / 100 * pageWidth;
    const y = parseFloat(mark.style.top) / 100 * pageHeight;
    const w = parseFloat(mark.style.width) / 100 * pageWidth;
    const h = parseFloat(mark.style.height) / 100 * pageHeight;
    ctx.globalAlpha = Number(style.opacity);
    ctx.globalCompositeOperation = 'multiply';
    if (mark.classList.contains('note-flag')) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = style.backgroundColor;
      ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `600 ${h * .68}px ${style.fontFamily}`;
      ctx.fillText(mark.textContent, x + w / 2, y + h * .54);
    } else if (mark.classList.contains('underline')) {
      ctx.fillStyle = style.borderBottomColor;
      ctx.fillRect(x, y + h - 2 * page.scale, w, 2 * page.scale);
    } else {
      const outline = (parseFloat(style.outlineWidth) || 0) * page.scale;
      ctx.fillStyle = style.backgroundColor;
      ctx.beginPath(); ctx.roundRect(x, y, w, h, (parseFloat(style.borderRadius) || 0) * page.scale); ctx.fill();
      if (outline && style.outlineStyle === 'solid') {
        ctx.strokeStyle = style.outlineColor; ctx.lineWidth = outline;
        ctx.beginPath();
        ctx.roundRect(x - outline / 2, y - outline / 2, w + outline, h + outline,
          (parseFloat(style.borderRadius) || 0) * page.scale + outline / 2);
        ctx.stroke();
      }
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
  const gl = canvas.getContext('webgl', { alpha: true, antialias: (devicePixelRatio || 1) >= 2, premultipliedAlpha: true });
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
    // Subpixel UV precision matters for small PDF text on large textures.
    const highPrecision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT).precision > 0;
    for (const [type, original] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const source = highPrecision ? original.replace('precision mediump float;', 'precision highp float;').replace('varying mediump vec2 v_uv;', 'varying highp vec2 v_uv;') : original;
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
    const uniforms = Object.fromEntries(['page', 'surface', 'shape', 'progress', 'origin', 'front', 'back']
      .map(name => [name, gl.getUniformLocation(program, `u_${name}`)]));
    gl.uniform1i(uniforms.front, 0); gl.uniform1i(uniforms.back, 1);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    return {
      kind: 'webgl',
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxSurfaceSize: Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS)),
      get surfaceSize() { return [gl.drawingBufferWidth, gl.drawingBufferHeight]; },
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
      draw({ width, height, surfaceWidth, surfaceHeight, originX, originY, shape }) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform2f(uniforms.page, width, height);
        gl.uniform2f(uniforms.surface, surfaceWidth, surfaceHeight);
        gl.uniform4f(uniforms.shape, shape.radius, shape.fold, shape.nx, shape.ny);
        gl.uniform1f(uniforms.progress, shape.progress);
        gl.uniform2f(uniforms.origin, originX, originY);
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
    maxTextureSize: Infinity,
    maxSurfaceSize: Infinity,
    get surfaceSize() { return [canvas.width, canvas.height]; },
    setPages(front, back) { images = [front, back]; },
    draw({ width, height, surfaceWidth, surfaceHeight, originX, originY, shape }) {
      ctx.setTransform(canvas.width / surfaceWidth, 0, 0, canvas.height / surfaceHeight, 0, 0);
      ctx.clearRect(0, 0, surfaceWidth, surfaceHeight);
      const points = [];
      for (let i = 0; i < mesh.vertices.length; i += 2) {
        const u = mesh.vertices[i], v = mesh.vertices[i + 1];
        const point = curlPoint(u, v, width, height, shape);
        const screen = projectPaper(point, width, height, originX);
        points.push({ ...point, screen: { x: screen.x, y: screen.y + originY }, u, v });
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
  const { width, height, surfaceWidth, surfaceHeight, originX, originY, shape } = geometry;
  const ctx = canvas.getContext('2d'), ratio = canvas.width / surfaceWidth;
  ctx.setTransform(ratio, 0, 0, canvas.height / surfaceHeight, 0, 0);
  ctx.clearRect(0, 0, surfaceWidth, surfaceHeight);
  if (shape.progress <= 0 || shape.progress >= 1) return;
  const outline = [0, 1, 2, 3].flatMap(edge => Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    const p = curlPoint(edge === 0 ? t : edge === 1 ? 1 : edge === 2 ? 1 - t : 0,
      edge === 0 ? 0 : edge === 1 ? t : edge === 2 ? 1 : 1 - t, width, height, shape);
    return { x: originX + p.x + p.z * .24, y: originY + p.y + p.z * .16 };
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
  // Safari has no canvas filter; blur the element there instead.
  if ('filter' in ctx) ctx.filter = `blur(${width * .014 * ratio}px)`;
  else canvas.style.filter = `blur(${width * .014}px)`;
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
    // Surface rectangle in container coordinates: the book plus room for the curl
    // to overhang, reduced to what the caller says can actually be seen.
    const padding = Math.ceil(width * .09), clip = options.clip;
    const bookWidth = Math.max(container.clientWidth, spine + width);
    let left = Math.floor(Math.min(-padding, spine - width * 1.1)), top = -padding;
    let right = bookWidth + padding, bottom = height + padding;
    if (clip) {
      left = Math.max(left, clip.left); top = Math.max(top, clip.top);
      right = Math.min(right, clip.right); bottom = Math.min(bottom, clip.bottom);
    } else left = -padding;
    // Start and end on whole device pixels, or the composited sheet is resampled.
    const step = options.step || 1;
    left = Math.floor(left / step + .001) * step; top = Math.floor(top / step + .001) * step;
    right = Math.floor(right / step + .001) * step; bottom = Math.floor(bottom / step + .001) * step;
    const surfaceWidth = Math.max(1, right - left), surfaceHeight = Math.max(1, bottom - top);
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
    // Match the original raster as well as the display: a zoomed or high-DPI
    // leaf must not become a lower-resolution copy when picked up. Hardware
    // limits are queried from this context rather than guessed fixed caps.
    // Widths are laid out on whole device pixels, so this ratio is exact and the
    // texture upload can be a verbatim copy of the page bitmap.
    const density = page => page?.canvas?.width ? page.canvas.width / (page.width * page.scale) : 0;
    const dpr = devicePixelRatio || 1;
    const textureDensity = Math.max(dpr, density(source), density(options.backPage));
    // A whole multiple of the display density composites without resampling blur.
    const limit = Math.min(renderer.maxSurfaceSize / Math.max(surfaceWidth, surfaceHeight),
      Math.sqrt(MAX_SURFACE_PIXELS / (surfaceWidth * surfaceHeight)));
    let ratio = dpr * Math.max(1, Math.min(Math.ceil(2 / dpr), Math.ceil(textureDensity / dpr - .01)));
    while (ratio > dpr && ratio > limit) ratio -= dpr;
    ratio = Math.min(ratio, limit);
    canvas.width = Math.max(1, Math.floor(surfaceWidth * ratio + .01));
    canvas.height = Math.max(1, Math.floor(surfaceHeight * ratio + .01));
    // A browser may allocate a smaller drawing buffer under memory pressure.
    const [bufferWidth, bufferHeight] = renderer.surfaceSize;
    if (bufferWidth < canvas.width || bufferHeight < canvas.height) {
      canvas.width = Math.max(1, bufferWidth); canvas.height = Math.max(1, bufferHeight);
    }
    Object.assign(canvas.style, { width: `${surfaceWidth}px`, height: `${surfaceHeight}px` });
    const sheet = document.createElement('div');
    sheet.className = 'turn-sheet'; sheet.setAttribute('aria-hidden', 'true');
    sheet.dataset.renderer = renderer.kind;
    Object.assign(sheet.style, { left: `${left}px`, top: `${top}px`, width: `${surfaceWidth}px`, height: `${surfaceHeight}px` });
    const shadow = document.createElement('canvas');
    shadow.className = 'turn-shadow';
    // The shadow is a blur; display density would only cost time.
    const shadowRatio = Math.min(1, ratio);
    shadow.width = Math.ceil(surfaceWidth * shadowRatio); shadow.height = Math.ceil(surfaceHeight * shadowRatio);
    Object.assign(shadow.style, { width: `${surfaceWidth}px`, height: `${surfaceHeight}px` });
    sheet.append(shadow, canvas);
    // This semantic marker also makes a printed/blank reverse easy to verify.
    const backMarker = document.createElement('span'); backMarker.className = 'turn-back';
    backMarker.dataset.page = options.backPage ? String(options.backPage.number) : 'blank';
    backMarker.hidden = true; sheet.append(backMarker);
    const textureRatio = Math.min(textureDensity, renderer.maxTextureSize / Math.max(width, height));
    const front = snapshot(source, width, height, textureRatio);
    const back = snapshot(options.backPage, width, height, textureRatio, true);
    renderer.setPages(front, back);
    sheet.dataset.textureWidth = String(front.width);
    sheet.dataset.textureHeight = String(front.height);
    sheet.dataset.sourceWidth = String(source?.canvas?.width || 0);
    sheet.dataset.sourceHeight = String(source?.canvas?.height || 0);
    sheet.dataset.surfaceWidth = String(canvas.width);
    sheet.dataset.surfaceHeight = String(canvas.height);
    sheet.dataset.resolutionLimited = String(textureRatio < textureDensity || ratio < dpr);
    turn = { sheet, shadow, front, back, width, height, originX: spine - left, originY: -top, surfaceWidth, surfaceHeight,
      backwards, progress: 0, grabY: options.originY ?? (options.corner === 'top' ? .12 : .88), frame: 0 };
    container.append(sheet); container.classList.add('is-turning');
    seek(0);
  }
  function seek(progress, options = {}) {
    if (!turn) return;
    turn.progress = Math.max(0, Math.min(1, progress));
    if (Number.isFinite(options.y)) turn.grabY = Math.max(0, Math.min(1, options.y));
    const physicalProgress = turn.backwards ? 1 - turn.progress : turn.progress;
    const shape = curlShape(physicalProgress, turn.width, turn.height, turn.grabY);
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
  return { prepare, seek, finish, clear, get active() { return Boolean(turn); } };
}
