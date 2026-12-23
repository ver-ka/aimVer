/**
 * The browser gave no WebGL context (graphics acceleration off, a blocked driver). Thrown by createArena,
 * and read by the error page (app/error.tsx), which must not load three: so it lives apart from the arena.
 */
export class NoWebGLError extends Error {
  constructor() {
    super('no WebGL context');
    this.name = 'NoWebGLError';
  }
}
