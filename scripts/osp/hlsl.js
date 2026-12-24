(async () => {
  const V1 = {
    v_min: ["v", "attribute vec4 a;void main(){gl_Position=a;}"],
    v_cv: ["v", "attribute vec3 position;attribute vec2 uv;uniform mat4 modelViewMatrix;uniform mat4 projectionMatrix;uniform vec3 list[4];varying vec2 vUv;varying vec3 vNormal;void main(){vUv=uv;vNormal=normalize(position)+list[2];gl_PointSize=3.0;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}"],
    v_fp: ["v", "attribute vec2 attrVertex;varying vec2 varyinTexCoordinate;uniform vec2 uniformOffset;void main(){varyinTexCoordinate=attrVertex+uniformOffset;gl_Position=vec4(attrVertex,0,1);}"],
    v_tex: ["v", "attribute vec4 a;uniform sampler2D s;varying vec4 c;void main(){c=texture2DLod(s,a.xy,0.0);gl_Position=a;}"],
    f_fp: ["f", "precision mediump float;varying vec2 varyinTexCoordinate;void main() {gl_FragColor=vec4(varyinTexCoordinate,0,1);}"],
    f_min: ["f", "precision mediump float;void main(){gl_FragColor=vec4(1.0,0.5,0.25,1.0);}"],
    f_data: ["f", "#extension GL_EXT_draw_buffers : enable\nprecision highp float;void main(){gl_FragData[0]=vec4(1.0);}"],
    f_tex: ["f", "#extension GL_OES_standard_derivatives : enable\nprecision highp float;uniform sampler2D s;uniform samplerCube q;varying vec2 vUv;varying vec3 vNormal;struct Light{vec3 color;float power;};uniform Light lights[2];float f(float x){return pow(x,2.0)+pow(x,4.0);}void main(){vec4 c=texture2D(s,vUv);if(c.a<0.5)discard;for(int i=0;i<2;i++){if(i==1)continue;c.rgb+=lights[i].color*lights[i].power;}c.x+=dFdx(vUv.x)+f(vUv.y);c+=textureCube(q,vNormal);gl_FragColor=c*gl_FragCoord.z;if(gl_FrontFacing)gl_FragColor.a=0.5;gl_FragColor.xy+=gl_PointCoord;}"],
    f_loop: ["f", "precision highp float;uniform float u[8];uniform int n;void main(){float s=0.0;for(int i=0;i<8;i++){if(i>=n)break;for(int j=0;j<3;j++){s+=u[i]*float(j);if(s>9.0)break;}}mat3 m=mat3(s);vec3 v=m*vec3(1.0,2.0,3.0);bvec3 b=lessThan(v,vec3(2.0));gl_FragColor=vec4(mod(v,2.0),any(b)?atan(v.x,v.y):sign(v.z));}"],
    f_depth: ["f", "#extension GL_EXT_frag_depth : enable\nprecision highp float;void main(){gl_FragColor=vec4(1.0);gl_FragDepthEXT=0.5;}"],
  };
  const H = "#version 300 es\n";
  const V2 = {
    v2_min: ["v", H + "in vec4 a;void main(){gl_Position=a;}"],
    v2_id: ["v", H + "uniform mat4 m;uniform highp usampler2D us;flat out int id;out vec3 c;const vec2 p[3]=vec2[3](vec2(0),vec2(1),vec2(2));void main(){id=gl_VertexID+gl_InstanceID;c=vec3(p[gl_VertexID%3],float(texelFetch(us,ivec2(1),0).x));gl_Position=m*vec4(p[gl_VertexID%3],0,1);}"],
    v2_ubo: ["v", H + "layout(std140) uniform Camera{mat4 view;mat4 proj;vec4 list[40];float t;};uniform Other{vec3 o;mat3 r;} other;in vec3 a;in uvec4 joints;out vec3 w;void main(){w=other.r*a+other.o;gl_Position=proj*view*vec4(a+list[int(joints.x)].xyz*t,1.0);}"],
    f2_min: ["f", H + "precision mediump float;out vec4 o;void main(){o=vec4(1);}"],
    f2_id: ["f", H + "precision highp float;flat in int id;in vec3 c;layout(location=0) out vec4 a;layout(location=1) out ivec4 b;void main(){a=vec4(c,1);b=ivec4(-id,id<<2,~id,id&7);}"],
    f2_tex: ["f", H + "precision highp float;precision highp sampler2DArray;precision highp sampler3D;precision highp sampler2DShadow;precision highp isampler2D;uniform sampler2D s;uniform sampler2DArray z;uniform sampler3D d;uniform sampler2DShadow h;uniform isampler2D n;in vec3 w;out vec4 o;void main(){ivec2 k=textureSize(s,1);o=texelFetchOffset(s,ivec2(gl_FragCoord.xy),0,ivec2(1,-1))+textureLod(z,w,2.0)+texture(d,w)+textureGrad(s,w.xy,dFdx(w.xy),dFdy(w.xy));o.x+=texture(h,w)+float(k.x)+float(textureSize(z,0).z);o.y+=float(texelFetch(n,k,0).y);}"],
    f2_int: ["f", H + "precision highp float;precision highp int;uniform int i;uniform uint u;uniform float x;out vec4 o;int g(int a){switch(a){case 0:return 1;case 1:a+=2;case 2:return a;default:break;}return -a;}void main(){int m=i%7;uint t=u>>3u;float y=isnan(x)?1.0:isinf(x)?2.0:floatBitsToInt(x)>0?round(x):trunc(x);uvec2 p=uvec2(packHalf2x16(vec2(x)),bitCount0(t));o=vec4(float(g(m)),float(t),y,float(p.x&1u));}".replace("bitCount0(t)", "t")],
    f2_ubo: ["f", H + "precision highp float;struct L{vec4 p;vec3 c;float r;};layout(std140) uniform Lights{L l[64];int n;};in vec3 w;out vec4 o;void main(){vec3 s=vec3(0);for(int i=0;i<n;++i){float d=length(l[i].p.xyz-w);if(d>l[i].r)continue;s+=l[i].c/(d*d+1.0);}o=vec4(tanh(s),1);}"],
    f2_noise: ["f", H + "precision highp float;uniform vec2 iResolution;uniform float iTime;out vec4 o;float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x),u.y);}void main(){vec2 uv=gl_FragCoord.xy/iResolution;float v=0.0,a=0.5;for(int i=0;i<5;i++){v+=a*noise(uv*8.0+iTime);uv=mat2(1.6,1.2,-1.2,1.6)*uv;a*=0.5;}o=vec4(vec3(v),1.0);}"],
  };
  const r = {}, make = (n, attributes) => document.createElement("canvas").getContext(n, attributes);
  for (const [kind, set] of [["webgl", V1], ["webgl2", V2]]) {
    const gl = make(kind); if (!gl) { r[kind] = null; continue; }
    for (const e of ["EXT_draw_buffers", "WEBGL_draw_buffers", "OES_standard_derivatives", "EXT_frag_depth"]) gl.getExtension(e);
    const info = gl.getExtension("WEBGL_debug_renderer_info"), dbg = gl.getExtension("WEBGL_debug_shaders");
    r[kind] = { renderer: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), debug: !!dbg, shaders: {}, linked: {} }; if (!dbg) continue;
    const made = {};
    for (const [name, [t, text]] of Object.entries(set)) {
      const s = gl.createShader(t === "v" ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER); gl.shaderSource(s, text);
      const early = dbg.getTranslatedShaderSource(s); gl.compileShader(s);
      r[kind].shaders[name] = { ok: gl.getShaderParameter(s, gl.COMPILE_STATUS), log: gl.getShaderInfoLog(s), early, text: dbg.getTranslatedShaderSource(s) }; made[name] = s;
    }
    const bad = gl.createShader(gl.VERTEX_SHADER); gl.shaderSource(bad, "void main(){gl_Position=1;}"); gl.compileShader(bad); r[kind].bad = dbg.getTranslatedShaderSource(bad);
    for (const [v, f] of kind === "webgl" ? [["v_min", "f_min"], ["v_fp", "f_fp"], ["v_cv", "f_tex"], ["v_min", "f_loop"]] : [["v2_min", "f2_min"], ["v2_id", "f2_id"], ["v2_ubo", "f2_ubo"], ["v2_min", "f2_noise"]]) {
      const p = gl.createProgram(); gl.attachShader(p, made[v]); gl.attachShader(p, made[f]); gl.linkProgram(p);
      r[kind].linked[v + "+" + f] = { ok: gl.getProgramParameter(p, gl.LINK_STATUS), v: dbg.getTranslatedShaderSource(made[v]), f: dbg.getTranslatedShaderSource(made[f]) };
    }
  }
  return r;
})()
