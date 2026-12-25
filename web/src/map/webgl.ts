/** What the layers that draw with WebGL on the map have in common. */

/**
 * From metres (east, north and up of `origin`, a point of the map in its own
 * units) to the screen. In doubles: the map's units are the whole Earth.
 */
export function matrixInMetres(main: ArrayLike<number>, origin: { x: number; y: number }, metre: number): Float32Array {
  const matrix = new Float32Array(16);
  for (let row = 0; row < 4; row++) {
    matrix[row] = main[row] * metre;
    matrix[4 + row] = -main[4 + row] * metre;
    matrix[8 + row] = main[8 + row] * metre;
    matrix[12 + row] = main[row] * origin.x + main[4 + row] * origin.y + main[12 + row];
  }
  return matrix;
}

export function buildProgram(gl: WebGL2RenderingContext, name: string, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(`${name} shader:`, gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.error(`${name} program:`, gl.getProgramInfoLog(program));
  return program;
}
