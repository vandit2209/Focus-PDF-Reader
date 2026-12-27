/** A developable cylindrical bend, measured in page pixels.
 * The unbent region stays on the book; the free region wraps through a half
 * cylinder and returns over it. Arc length is preserved, so type bends instead
 * of being squeezed by a flat rotateY transform. Radius vanishes at both rests.
 */
export function curlShape(progress, width, height, originY = 0.85) {
  const p = Math.max(0, Math.min(1, progress));
  const lift = Math.sin(Math.PI * p);
  const radius = width * 0.145 * lift;
  const angle = (originY - 0.5) * 0.8 * lift * Math.min(1, width * 1.4 / height);
  const nx = Math.cos(angle), ny = Math.sin(angle);
  // Keep the fold outside the spine even for unusually tall pages.
  const fold = Math.max(width * (1 - p) - Math.PI * radius / 2, Math.abs(ny) * height / 2);
  return { radius, fold, nx, ny, progress: p };
}
export function curlPoint(u, v, width, height, shape) {
  const x = u * width, y = (v - 0.5) * height;
  const { radius, fold, nx, ny, progress } = shape;
  if (progress <= 0) return { x, y: y + height / 2, z: 0, nx: 0, ny: 0, nz: 1 };
  if (progress >= 1) return { x: -x, y: y + height / 2, z: 0, nx: 0, ny: 0, nz: -1 };
  const distance = x * nx + y * ny - fold;
  if (distance <= 0) return { x, y: y + height / 2, z: 0, nx: 0, ny: 0, nz: 1 };
  const angle = Math.min(Math.PI, distance / Math.max(radius, 0.0001));
  const along = radius * Math.sin(angle) - Math.max(0, distance - Math.PI * radius);
  const delta = along - distance;
  return { x: x + delta * nx, y: y + delta * ny + height / 2,
    z: radius * (1 - Math.cos(angle)), nx: -Math.sin(angle) * nx,
    ny: -Math.sin(angle) * ny, nz: Math.cos(angle) };
}
export function projectPaper(point, width, height, spine, padding = 0) {
  const perspective = width * 5 / (width * 5 - point.z);
  return { x: padding + spine + point.x * perspective,
    y: padding + height / 2 + (point.y - height / 2) * perspective };
}
