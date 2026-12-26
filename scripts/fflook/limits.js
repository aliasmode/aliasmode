(async () => {
    const out = {limits: {}};
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
        const links = (vertex, fragment) => {
            const program = gl.createProgram();
            for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
                const shader = gl.createShader(type);
                gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n' + source);
                gl.compileShader(shader); gl.attachShader(program, shader);
            }
            gl.linkProgram(program);
            return gl.getProgramParameter(program, gl.LINK_STATUS);
        };
        const varyings = (count) => {
            const names = Array.from({length: count}, (_, i) => `v${i}`);
            return links(names.map((n) => `out vec4 ${n};`).join('') + `void main() { ${names.map((n, i) => `${n} = vec4(${i}.);`).join('')} gl_Position = vec4(0.); }`,
                         names.map((n) => `in vec4 ${n};`).join('') + `out vec4 c; void main() { c = ${names.join(' + ')}; }`);
        };
        const uniforms = (count) => links('void main() { gl_Position = vec4(0.); }',
            `uniform vec4 u[${count}]; out vec4 c; void main() { vec4 t = vec4(0.); for (int i = 0; i < ${count}; i++) t += u[i]; c = t; }`);
        const textures = (count) => [Array.from({length: count}, (_, i) => `uniform sampler2D s${i};`).join(''),
            Array.from({length: count}, (_, i) => `texture(s${i}, vec2(0.))`).join(' + ')];
        const blocks = (count) => [Array.from({length: count}, (_, i) => `uniform B${i} { vec4 b${i}; };`).join(''),
            Array.from({length: count}, (_, i) => `b${i}`).join(' + ')];
        const inVertex = ([names, sum]) => links(`${names} void main() { gl_Position = ${sum}; }`, 'out vec4 c; void main() { c = vec4(1.); }');
        const inFragment = ([names, sum]) => links('void main() { gl_Position = vec4(0.); }', `${names} out vec4 c; void main() { c = ${sum}; }`);
        const holds = (size, make) => { while (gl.getError()) {} make(size); return gl.getError() === gl.NO_ERROR; };
        const texture = (width) => { gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); };
        const buffer = (width) => { gl.bindRenderbuffer(gl.RENDERBUFFER, gl.createRenderbuffer()); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, 1); };
        for (const [name, test] of [
            ['MAX_VARYING_VECTORS', varyings],
            ['MAX_FRAGMENT_UNIFORM_VECTORS', uniforms],
            ['MAX_VERTEX_UNIFORM_VECTORS', (count) => links(`uniform vec4 u[${count}]; void main() { gl_Position = u[int(u[0].x)]; }`, 'out vec4 c; void main() { c = vec4(1.); }')],
            ['MAX_VERTEX_TEXTURE_IMAGE_UNITS', (count) => inVertex(textures(count))],
            ['MAX_TEXTURE_IMAGE_UNITS', (count) => inFragment(textures(count))],
            ['MAX_VERTEX_UNIFORM_BLOCKS', (count) => inVertex(blocks(count))],
            ['MAX_FRAGMENT_UNIFORM_BLOCKS', (count) => inFragment(blocks(count))],
            ['MAX_TEXTURE_SIZE', (size) => holds(size, texture)],
            ['MAX_RENDERBUFFER_SIZE', (size) => holds(size, buffer)],
        ]) {
            const limit = gl.getParameter(gl[name]);
            out.limits[name] = [limit, test(limit), test(limit + 1)];
        }

        while (gl.getError()) {}
        const block = gl.createBuffer();
        const extra = (name, call) => { const limit = gl.getParameter(gl[name]); const at = (n) => { while (gl.getError()) {} call(n); return gl.getError() === 0; }; out.limits[name] = [limit, at(limit), at(limit + 1)]; };
        extra('MAX_UNIFORM_BUFFER_BINDINGS', (n) => gl.bindBufferBase(gl.UNIFORM_BUFFER, n - 1, block));
        extra('MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS', (n) => gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, n - 1, gl.createBuffer()));
        extra('MAX_VERTEX_ATTRIBS', (n) => gl.enableVertexAttribArray(n - 1));
        extra('MAX_COMBINED_TEXTURE_IMAGE_UNITS', (n) => gl.activeTexture(gl.TEXTURE0 + n - 1));
        gl.activeTexture(gl.TEXTURE0);
        extra('MAX_3D_TEXTURE_SIZE', (n) => { gl.bindTexture(gl.TEXTURE_3D, gl.createTexture()); gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, n, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null); });
        extra('MAX_ARRAY_TEXTURE_LAYERS', (n) => { gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture()); gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, 1, 1, n, 0, gl.RED, gl.UNSIGNED_BYTE, null); });
        extra('MAX_CUBE_MAP_TEXTURE_SIZE', (n) => { gl.bindTexture(gl.TEXTURE_CUBE_MAP, gl.createTexture()); gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, null); });
        extra('MAX_SAMPLES', (n) => { gl.bindRenderbuffer(gl.RENDERBUFFER, gl.createRenderbuffer()); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA8, 8, 8); });
        extra('MAX_DRAW_BUFFERS', (n) => { gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer()); gl.drawBuffers(Array(n).fill(gl.NONE)); });
        extra('MAX_COLOR_ATTACHMENTS', (n) => { gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer()); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + n - 1, gl.RENDERBUFFER, null); });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        for (const name of ['MAX_UNIFORM_BLOCK_SIZE', 'MAX_COMBINED_UNIFORM_BLOCKS', 'MAX_VERTEX_OUTPUT_COMPONENTS', 'MAX_FRAGMENT_INPUT_COMPONENTS', 'MAX_VARYING_COMPONENTS', 'UNIFORM_BUFFER_OFFSET_ALIGNMENT', 'MAX_TEXTURE_LOD_BIAS', 'MAX_ELEMENT_INDEX', 'MIN_PROGRAM_TEXEL_OFFSET', 'MAX_PROGRAM_TEXEL_OFFSET', 'MAX_SERVER_WAIT_TIMEOUT', 'SUBPIXEL_BITS']) out.limits[name] = [gl.getParameter(gl[name])];
    }
    return out;
})()