(async () => {
  const hash = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)), 0, 8)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return null;
  const read = [gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL)];
  for (const [type, source] of [["VERTEX_SHADER", `uniform mat4 m; in vec4 a; void main() { gl_PointSize = 3.0; gl_Position = m * a; }`],
      ["FRAGMENT_SHADER", `precision highp float; uniform sampler2D s; uniform int n; out vec4 o; void main() {
         o = texelFetchOffset(s, textureSize(s, 1), 0, ivec2(1, -1)); switch (n) { case 0: o.x += 1.0; case 1: o.y = pow(o.y, 2.0); } }`]]) {
    const shader = gl.createShader(gl[type]);
    gl.shaderSource(shader, "#version 300 es\n" + source); gl.compileShader(shader);
    gl.shaderSource(shader, "not compiled");
    const text = gl.getExtension("WEBGL_debug_shaders").getTranslatedShaderSource(shader);
    read.push(text.startsWith("// INITIAL HLSL BEGIN"), await hash(text), gl.getShaderInfoLog(shader).includes("fall-through"));
  }
  return read;
})()
