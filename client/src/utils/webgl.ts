/**
 * Probes WebGL support without instantiating `THREE.WebGLRenderer`, which logs
 * `console.error` messages on environments where WebGL is disabled (e.g. headless CI).
 */
export function canCreateWebGLContext(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}
