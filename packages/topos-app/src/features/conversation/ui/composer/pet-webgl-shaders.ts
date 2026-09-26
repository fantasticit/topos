const VERTEX_SHADER = `
attribute vec2 a_position;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_uv = a_uv;
}`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_offset;
uniform vec2 u_next_offset;
uniform vec2 u_scale;
uniform float u_mix;
varying vec2 v_uv;
void main() {
  vec4 current = texture2D(u_texture, u_offset + v_uv * u_scale);
  if (u_mix <= 0.0) {
    gl_FragColor = current;
    return;
  }
  vec4 next = texture2D(u_texture, u_next_offset + v_uv * u_scale);
  current.rgb *= current.a;
  next.rgb *= next.a;
  vec4 mixed = mix(current, next, u_mix);
  if (mixed.a > 0.0) {
    mixed.rgb /= mixed.a;
  }
  gl_FragColor = mixed;
}`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new Error('WebGL shader creation failed');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    throw new Error('WebGL shader compilation failed');
  }
  return shader;
}

export function createPetWebglProgram(gl: WebGLRenderingContext): WebGLProgram {
  const program = gl.createProgram();
  if (program === null) {
    throw new Error('WebGL program creation failed');
  }
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error('WebGL link failed');
  }
  return program;
}
