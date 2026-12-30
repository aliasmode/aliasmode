(async () => {
    const hex = (text) => Uint8Array.from(text.match(/../g), (byte) => parseInt(byte, 16));
    const ASTC44 = hex('8d8f76c05c90c3c88c6f2e79af1e6dce13e856ad455a4640498500779f212973df830e67948dc39d6b27340b570f1f8ccfc3ded4fb2fc755c750c30a09f199c22f030080a8c86b908ee86186c5ae51c79ec32a35d35fd2e7de4556ae01638c040e2fe492d5e6f4d4e9cbb0134d6eef7c23e8eed65c9794f79ed6a84cb0dda3984fa758d40835b6f680d48e00b5e942d81ff54eabf7b1a84345a073c2021514309d27199b59d7abb085b2cd2ecc0974a741d28a320499eb5c554c5c1b8d6efa204220755ffb97853a0747cb68fd39dc00230c9b8e87c290fb989601981282f92e9d8770448b9312eab2d1b1582747516f3dd7af3ef9bcc7e6ca0b5415f7b18aad');
    const ASTC85 = hex('5ea3d210b9f4a40eb83411a53b629a33fd8550d135f36e61e890ee962c98183d22c4625566bc9fd3f96e5054a6e231f9efa1896e21c70efd3640ef680d9b0cec');
    const etc = '4a4a2ef0 00000013'.replace(' ', ''), etcAlpha = 'c0510000 00000000'.replace(' ', ''), punch = '4b286ef2 00000013'.replace(' ', '');
    const eac = '80420000 00000fff'.replace(' ', '');
    const twice = (block) => hex(block + block.replace(/^../, '99') + block.replace(/^../, '21') + block);
    // name, extension, number, width, height, blocks
    const FORMATS = [
        ['astc 4x4', 'WEBGL_compressed_texture_astc', 0x93B0, 16, 16, ASTC44], ['astc 4x4 srgb', 'WEBGL_compressed_texture_astc', 0x93D0, 16, 16, ASTC44],
        ['astc 8x5', 'WEBGL_compressed_texture_astc', 0x93B5, 16, 10, ASTC85], ['astc 8x5 edge', 'WEBGL_compressed_texture_astc', 0x93B5, 13, 7, ASTC85],
        ['etc1', 'WEBGL_compressed_texture_etc1', 0x8D64, 8, 8, twice(etc)], ['rgb8 etc2', 'WEBGL_compressed_texture_etc', 0x9274, 8, 8, twice(etc)],
        ['srgb8 etc2', 'WEBGL_compressed_texture_etc', 0x9275, 8, 8, twice(etc)], ['punch etc2', 'WEBGL_compressed_texture_etc', 0x9276, 8, 8, twice(punch)],
        ['rgba8 etc2', 'WEBGL_compressed_texture_etc', 0x9278, 8, 4, hex(etcAlpha + etc + etcAlpha + etc)], ['srgb8 alpha8 etc2', 'WEBGL_compressed_texture_etc', 0x9279, 8, 4, hex(etcAlpha + etc + etcAlpha + etc)],
        ['r11', 'WEBGL_compressed_texture_etc', 0x9270, 8, 8, twice(eac)], ['signed r11', 'WEBGL_compressed_texture_etc', 0x9271, 8, 8, twice(eac)],
        ['rg11', 'WEBGL_compressed_texture_etc', 0x9272, 8, 4, hex(eac + eac + eac + eac)], ['signed rg11', 'WEBGL_compressed_texture_etc', 0x9273, 8, 4, hex(eac + eac + eac + eac)]];
    const out = {};
    for (const kind of ['webgl', 'webgl2']) {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16;
        const gl = canvas.getContext(kind, {alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true});
        if (!gl) { out[kind] = null; continue; }
        const row = out[kind] = {extensions: gl.getSupportedExtensions().filter((name) => name.includes('compress')).sort(), count: gl.getSupportedExtensions().length, pictures: {}};
        const program = gl.createProgram();
        for (const [type, source] of [[gl.VERTEX_SHADER, 'attribute vec2 p; varying vec2 u; void main() { u = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }'],
                                      [gl.FRAGMENT_SHADER, 'precision highp float; varying vec2 u; uniform sampler2D s; uniform float sign; void main() { vec4 c = texture2D(s, u); gl_FragColor = sign > 0. ? c * .5 + .5 : c; }']]) {
            const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
        }
        gl.bindAttribLocation(program, 0, 'p'); gl.linkProgram(program); gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        const errors = () => { const all = []; for (let e; (e = gl.getError());) all.push(e); return all; };
        const draw = (width, height, signed) => {
            gl.viewport(0, 0, width, height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform1f(gl.getUniformLocation(program, 'sign'), signed ? 1 : 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3); const pixels = new Uint8Array(width * height * 4); gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return btoa(String.fromCharCode(...pixels));
        };
        const fresh = (filter) => {
            gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
            for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
        };
        for (const [name, extension, format, width, height, blocks] of FORMATS) {
            const object = gl.getExtension(extension), seen = {}, signed = name.startsWith('signed');
            if (!object) { row.pictures[name] = null; continue; }
            if (object.getSupportedProfiles) seen.profiles = object.getSupportedProfiles();
            errors(); fresh(gl.NEAREST);
            gl.compressedTexImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, blocks); seen.upload = errors(); seen.pixels = draw(width, height, signed);
            // the calls that a compressed texture refuses
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); seen.plainPart = errors();
            gl.generateMipmap(gl.TEXTURE_2D); seen.mipmap = errors();
            const buffer = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, buffer); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D), 0);
            seen.target = [gl.checkFramebufferStatus(gl.FRAMEBUFFER), errors()]; gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            const size = blocks.length / (Math.ceil(width / (name.startsWith('astc 8') ? 8 : 4)) * Math.ceil(height / (name.startsWith('astc 8') ? 5 : 4))), [bw, bh] = name.startsWith('astc 8') ? [8, 5] : [4, 4];
            gl.compressedTexSubImage2D(gl.TEXTURE_2D, 0, bw, 0, Math.min(bw, width - bw), Math.min(bh, height), format, blocks.slice(0, size)); seen.part = errors(); seen.partPixels = draw(width, height, signed);
            gl.compressedTexSubImage2D(gl.TEXTURE_2D, 0, 1, 0, bw, bh, format, blocks.slice(0, size)); seen.unaligned = errors();
            gl.compressedTexImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, blocks.slice(1)); seen.short = errors();
            fresh(gl.LINEAR); gl.compressedTexImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, blocks); seen.linear = draw(width, height, signed); errors();
            if (kind === 'webgl2') {
                fresh(gl.NEAREST); gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height); seen.storage = errors(); seen.empty = draw(width, height, signed);
                gl.compressedTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, format, blocks); seen.storagePart = errors(); seen.storagePixels = draw(width, height, signed) === seen.pixels;
                gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, gl.createBuffer()); const shifted = new Uint8Array(blocks.length + 16); shifted.set(blocks, 16); gl.bufferData(gl.PIXEL_UNPACK_BUFFER, shifted, gl.STATIC_DRAW);
                fresh(gl.NEAREST); gl.compressedTexImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, blocks.length, 16); seen.buffer = errors(); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null); seen.bufferPixels = draw(width, height, signed) === seen.pixels;
                gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture()); gl.compressedTexImage3D(gl.TEXTURE_2D_ARRAY, 0, format, width, height, 2, 0, new Uint8Array(blocks.length * 2)); seen.array = errors();
                gl.bindTexture(gl.TEXTURE_3D, gl.createTexture()); gl.compressedTexImage3D(gl.TEXTURE_3D, 0, format, width, height, 2, 0, new Uint8Array(blocks.length * 2)); seen.volume = errors();
            }
            row.pictures[name] = seen;
        }
        row.formats = gl.getParameter(gl.COMPRESSED_TEXTURE_FORMATS).length;
        if (kind === 'webgl2') {
            const most = gl.getParameter(gl.MAX_UNIFORM_BUFFER_BINDINGS), block = gl.createBuffer(); errors(); gl.bindBufferBase(gl.UNIFORM_BUFFER, most - 1, block); const last = errors(); gl.bindBufferBase(gl.UNIFORM_BUFFER, most, block);
            row.bindings = [most, last, errors()];
        }
    }
    return out;
})()
