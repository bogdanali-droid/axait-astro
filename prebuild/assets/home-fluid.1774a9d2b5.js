/*
 * Fluid discret în hero-ul Acasă (6 dec 2026, aprobat de Bogdan). Versiune curățată și redusă din
 * WebGL Fluid Simulation, https://github.com/PavelDoGreat/WebGL-Fluid-Simulation (commit a2d2929).
 *
 * MIT License
 *
 * Copyright (c) 2017 Pavel Dobryakov
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Ce s-a schimbat față de original (sursa: projects/axait-site-v4/v41/vendor/webgl-fluid/, nepublicată):
 *  - scos: Google Analytics, linkurile promo și window.open, dat.gui/meniul, tastatura, captura de ecran, bloom, sunrays, dithering (fără fișiere externe);
 *  - păstrat: simularea (splat, advecție, divergență, curl/vorticitate, presiune, gradient) și randarea, cu umbrire;
 *  - culori doar din sigla AXA IT (cyan #00B9F2 -> albastru #1E6FBF), intensitate redusă, canvas transparent sub text (aria-hidden);
 *  - pornește după primul paint (load + idle); oprit la prefers-reduced-motion, la tab ascuns, în afara ecranului și la „Oprește animația”;
 *  - fără WebGL (sau fără texturi float randabile): canvasul se scoate, hero-ul rămâne cum e. Fără rețea, fără Date(), fără stocare.
 * Interacțiune: mișcarea mouse-ului peste hero lasă o urmă slabă (doar mouse/creion; pe ecrane tactile doar mișcarea ambientală).
 */
(function () {
  'use strict';
  var canvas = document.querySelector('canvas[data-fluid]');
  if (!canvas) { return; }
  var hero = canvas.parentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
  var reduced = function () { return !!(mq && mq.matches); };
  var drop = function () { if (canvas.parentNode) { canvas.parentNode.removeChild(canvas); } };

  var C = {
    SIM: 64, DYE: coarse ? 256 : 512, DENS_DISS: 1.1, VEL_DISS: 0.35, PRESSURE: 0.8, PRESSURE_IT: 12,
    CURL: 16, RADIUS: 0.32, FORCE: 2600, INTENSITY: 0.62, MAX_DPR: 1.5
  };
  /* paleta siglei: cyan #00B9F2 -> albastru #1E6FBF (liniar, 0..1) */
  var A = [0 / 255, 185 / 255, 242 / 255]; var B = [30 / 255, 111 / 255, 191 / 255];
  function color(k) {
    var t = Math.random();
    var s = (k || 0.11) * (0.75 + Math.random() * 0.5);
    return { r: (A[0] + (B[0] - A[0]) * t) * s, g: (A[1] + (B[1] - A[1]) * t) * s, b: (A[2] + (B[2] - A[2]) * t) * s };
  }

  function boot() {
    if (reduced()) { return; }
    var params = { alpha: true, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: false, premultipliedAlpha: true, powerPreference: 'low-power' };
    var gl = canvas.getContext('webgl2', params); var isGL2 = !!gl;
    if (!gl) { gl = canvas.getContext('webgl', params) || canvas.getContext('experimental-webgl', params); }
    if (!gl) { drop(); return; }
    var halfFloat; var linear;
    if (isGL2) { gl.getExtension('EXT_color_buffer_float'); linear = gl.getExtension('OES_texture_float_linear'); } else {
      halfFloat = gl.getExtension('OES_texture_half_float'); linear = gl.getExtension('OES_texture_half_float_linear');
      if (!halfFloat) { drop(); return; }
    }
    var texType = isGL2 ? gl.HALF_FLOAT : halfFloat.HALF_FLOAT_OES;
    function supported(internal, format) {
      var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, 4, 4, 0, format, texType, null);
      var fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.deleteFramebuffer(fb); gl.deleteTexture(tex);
      return ok;
    }
    function fmt(internal, format) {
      if (supported(internal, format)) { return { i: internal, f: format }; }
      if (isGL2 && internal === gl.R16F) { return fmt(gl.RG16F, gl.RG); }
      if (isGL2 && internal === gl.RG16F) { return fmt(gl.RGBA16F, gl.RGBA); }
      return null;
    }
    var RGBA = isGL2 ? fmt(gl.RGBA16F, gl.RGBA) : fmt(gl.RGBA, gl.RGBA);
    var RG = isGL2 ? fmt(gl.RG16F, gl.RG) : fmt(gl.RGBA, gl.RGBA);
    var R = isGL2 ? fmt(gl.R16F, gl.RED) : fmt(gl.RGBA, gl.RGBA);
    if (!RGBA || !RG || !R) { drop(); return; }
    if (!linear) { C.DYE = 256; }

    function shader(type, src, defs) {
      var s = gl.createShader(type); gl.shaderSource(s, (defs || []).map(function (d) { return '#define ' + d + '\n'; }).join('') + src); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    }
    function Program(vs, fs) {
      var p = gl.createProgram(); gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { throw new Error('link'); }
      var u = {}; var n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < n; i++) { var name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
      this.u = u; this.bind = function () { gl.useProgram(p); };
    }
    var HEAD = 'precision highp float;\nprecision highp sampler2D;\nvarying vec2 vUv;\nvarying vec2 vL;\nvarying vec2 vR;\nvarying vec2 vT;\nvarying vec2 vB;\n';
    var VS = shader(gl.VERTEX_SHADER, 'precision highp float;\nattribute vec2 aPosition;\nvarying vec2 vUv;\nvarying vec2 vL;\nvarying vec2 vR;\nvarying vec2 vT;\nvarying vec2 vB;\nuniform vec2 texelSize;\n' +
      'void main(){vUv=aPosition*0.5+0.5;vL=vUv-vec2(texelSize.x,0.0);vR=vUv+vec2(texelSize.x,0.0);vT=vUv+vec2(0.0,texelSize.y);vB=vUv-vec2(0.0,texelSize.y);gl_Position=vec4(aPosition,0.0,1.0);}');
    var FS = {
      copy: 'uniform sampler2D uTexture;\nvoid main(){gl_FragColor=texture2D(uTexture,vUv);}',
      clear: 'uniform sampler2D uTexture;\nuniform float value;\nvoid main(){gl_FragColor=value*texture2D(uTexture,vUv);}',
      splat: 'uniform sampler2D uTarget;\nuniform float aspectRatio;\nuniform vec3 color;\nuniform vec2 point;\nuniform float radius;\n' +
        'void main(){vec2 p=vUv-point.xy;p.x*=aspectRatio;vec3 s=exp(-dot(p,p)/radius)*color;vec3 base=texture2D(uTarget,vUv).xyz;gl_FragColor=vec4(base+s,1.0);}',
      advection: 'uniform sampler2D uVelocity;\nuniform sampler2D uSource;\nuniform vec2 texelSize;\nuniform vec2 dyeTexelSize;\nuniform float dt;\nuniform float dissipation;\n' +
        'vec4 bilerp(sampler2D sam,vec2 uv,vec2 ts){vec2 st=uv/ts-0.5;vec2 i=floor(st);vec2 f=fract(st);vec4 a=texture2D(sam,(i+vec2(0.5,0.5))*ts);vec4 b=texture2D(sam,(i+vec2(1.5,0.5))*ts);vec4 c=texture2D(sam,(i+vec2(0.5,1.5))*ts);vec4 d=texture2D(sam,(i+vec2(1.5,1.5))*ts);return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}\n' +
        'void main(){\n#ifdef MANUAL_FILTERING\nvec2 coord=vUv-dt*bilerp(uVelocity,vUv,texelSize).xy*texelSize;vec4 result=bilerp(uSource,coord,dyeTexelSize);\n#else\nvec2 coord=vUv-dt*texture2D(uVelocity,vUv).xy*texelSize;vec4 result=texture2D(uSource,coord);\n#endif\nfloat decay=1.0+dissipation*dt;gl_FragColor=result/decay;}',
      divergence: 'uniform sampler2D uVelocity;\nvoid main(){float L=texture2D(uVelocity,vL).x;float R=texture2D(uVelocity,vR).x;float T=texture2D(uVelocity,vT).y;float B=texture2D(uVelocity,vB).y;vec2 C=texture2D(uVelocity,vUv).xy;' +
        'if(vL.x<0.0){L=-C.x;}if(vR.x>1.0){R=-C.x;}if(vT.y>1.0){T=-C.y;}if(vB.y<0.0){B=-C.y;}gl_FragColor=vec4(0.5*(R-L+T-B),0.0,0.0,1.0);}',
      curl: 'uniform sampler2D uVelocity;\nvoid main(){float L=texture2D(uVelocity,vL).y;float R=texture2D(uVelocity,vR).y;float T=texture2D(uVelocity,vT).x;float B=texture2D(uVelocity,vB).x;gl_FragColor=vec4(0.5*(R-L-T+B),0.0,0.0,1.0);}',
      vorticity: 'uniform sampler2D uVelocity;\nuniform sampler2D uCurl;\nuniform float curl;\nuniform float dt;\n' +
        'void main(){float L=texture2D(uCurl,vL).x;float R=texture2D(uCurl,vR).x;float T=texture2D(uCurl,vT).x;float B=texture2D(uCurl,vB).x;float C=texture2D(uCurl,vUv).x;' +
        'vec2 force=0.5*vec2(abs(T)-abs(B),abs(R)-abs(L));force/=length(force)+0.0001;force*=curl*C;force.y*=-1.0;vec2 v=texture2D(uVelocity,vUv).xy;v+=force*dt;v=min(max(v,-1000.0),1000.0);gl_FragColor=vec4(v,0.0,1.0);}',
      pressure: 'uniform sampler2D uPressure;\nuniform sampler2D uDivergence;\nvoid main(){float L=texture2D(uPressure,vL).x;float R=texture2D(uPressure,vR).x;float T=texture2D(uPressure,vT).x;float B=texture2D(uPressure,vB).x;float d=texture2D(uDivergence,vUv).x;gl_FragColor=vec4((L+R+B+T-d)*0.25,0.0,0.0,1.0);}',
      gradient: 'uniform sampler2D uPressure;\nuniform sampler2D uVelocity;\nvoid main(){float L=texture2D(uPressure,vL).x;float R=texture2D(uPressure,vR).x;float T=texture2D(uPressure,vT).x;float B=texture2D(uPressure,vB).x;vec2 v=texture2D(uVelocity,vUv).xy;v-=vec2(R-L,T-B);gl_FragColor=vec4(v,0.0,1.0);}',
      /* afișare: umbrire ca în original, intensitate redusă; alfa = canalul maxim (canvas transparent peste navy, premultiplicat) */
      display: 'uniform sampler2D uTexture;\nuniform vec2 texelSize;\nuniform float intensity;\n' +
        'void main(){vec3 c=texture2D(uTexture,vUv).rgb;vec3 lc=texture2D(uTexture,vL).rgb;vec3 rc=texture2D(uTexture,vR).rgb;vec3 tc=texture2D(uTexture,vT).rgb;vec3 bc=texture2D(uTexture,vB).rgb;' +
        'float dx=length(rc)-length(lc);float dy=length(tc)-length(bc);vec3 n=normalize(vec3(dx,dy,length(texelSize)));float diffuse=clamp(dot(n,vec3(0.0,0.0,1.0))+0.7,0.7,1.0);c*=diffuse*intensity;c=min(c,vec3(0.85));' +
        'float a=max(c.r,max(c.g,c.b));gl_FragColor=vec4(c,a);}'
    };
    var P = {};
    try {
      if (!VS) { throw new Error('vs'); }
      Object.keys(FS).forEach(function (k) {
        var fs = shader(gl.FRAGMENT_SHADER, HEAD + FS[k], k === 'advection' && !linear ? ['MANUAL_FILTERING'] : null);
        if (!fs) { throw new Error(k); }
        P[k] = new Program(VS, fs);
      });
    } catch (e) { drop(); return; }

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.enableVertexAttribArray(0);
    function blit(t) {
      if (t) { gl.viewport(0, 0, t.w, t.h); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); } else { gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }
    function fbo(w, h, f, filter) {
      gl.activeTexture(gl.TEXTURE0); var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, f.i, w, h, 0, f.f, texType, null);
      var fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      return { tex: tex, fbo: fb, w: w, h: h, tx: 1 / w, ty: 1 / h, attach: function (id) { gl.activeTexture(gl.TEXTURE0 + id); gl.bindTexture(gl.TEXTURE_2D, tex); return id; }, free: function () { gl.deleteFramebuffer(fb); gl.deleteTexture(tex); } };
    }
    function dbl(w, h, f, filter) {
      var a = fbo(w, h, f, filter); var b = fbo(w, h, f, filter);
      return { w: w, h: h, tx: 1 / w, ty: 1 / h, get read() { return a; }, get write() { return b; }, swap: function () { var t = a; a = b; b = t; }, free: function () { a.free(); b.free(); } };
    }
    function res(r) {
      var ar = gl.drawingBufferWidth / gl.drawingBufferHeight; if (ar < 1) { ar = 1 / ar; }
      var lo = Math.round(r); var hi = Math.round(r * ar);
      return gl.drawingBufferWidth > gl.drawingBufferHeight ? { w: hi, h: lo } : { w: lo, h: hi };
    }
    var dye; var vel; var div; var crl; var prs;
    var filt = linear ? gl.LINEAR : gl.NEAREST;
    function initFBOs() {
      [dye, vel, div, crl, prs].forEach(function (x) { if (x) { x.free(); } });
      var s = res(C.SIM); var d = res(C.DYE);
      gl.disable(gl.BLEND);
      dye = dbl(d.w, d.h, RGBA, filt); vel = dbl(s.w, s.h, RG, filt);
      div = fbo(s.w, s.h, R, gl.NEAREST); crl = fbo(s.w, s.h, R, gl.NEAREST); prs = dbl(s.w, s.h, R, gl.NEAREST);
    }
    /* canvasul acoperă doar zona textului (până puțin sub începutul panoului): mai puțin GPU, fără margini tari (masca e în CSS) */
    var pn = hero.querySelector('.pn');
    function fit() {
      var hr = hero.getBoundingClientRect();
      var h = pn ? Math.round(pn.getBoundingClientRect().top - hr.top + Math.min(140, pn.offsetHeight)) : Math.round(hr.height);
      h = Math.max(240, Math.min(h, Math.round(hr.height)));
      if (canvas.style.height !== h + 'px') { canvas.style.height = h + 'px'; }
    }
    function resize() {
      fit();
      var dpr = Math.min(window.devicePixelRatio || 1, C.MAX_DPR);
      var w = Math.max(1, Math.floor(canvas.clientWidth * dpr)); var h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; return true; }
      return false;
    }
    function radius(r) { var ar = canvas.width / canvas.height; return ar > 1 ? r * ar : r; }
    function splat(x, y, dx, dy, c) {
      P.splat.bind();
      gl.uniform1i(P.splat.u.uTarget, vel.read.attach(0)); gl.uniform1f(P.splat.u.aspectRatio, canvas.width / canvas.height);
      gl.uniform2f(P.splat.u.point, x, y); gl.uniform3f(P.splat.u.color, dx, dy, 0); gl.uniform1f(P.splat.u.radius, radius(C.RADIUS / 100));
      blit(vel.write); vel.swap();
      gl.uniform1i(P.splat.u.uTarget, dye.read.attach(0)); gl.uniform3f(P.splat.u.color, c.r, c.g, c.b);
      blit(dye.write); dye.swap();
    }
    /* mișcare ambientală: pete mici pe marginile hero-ului (nu în spatele titlului), forță mică */
    function portrait() { return canvas.width < canvas.height; }
    function ambient(n) {
      for (var i = 0; i < n; i++) {
        var left = Math.random() < 0.5;
        var edge = portrait() ? 0.34 : 0.22; /* pe ecrane înguste marginile sunt mai late, altfel efectul nu se vede */
        var x = left ? Math.random() * edge : 1 - edge + Math.random() * edge;
        var y = 0.25 + Math.random() * 0.7;
        splat(x, y, (left ? 1 : -1) * (180 + Math.random() * 260), 220 * (Math.random() - 0.5), color(portrait() ? 1.25 : 0.9));
      }
    }
    function step(dt) {
      gl.disable(gl.BLEND);
      P.curl.bind(); gl.uniform2f(P.curl.u.texelSize, vel.tx, vel.ty); gl.uniform1i(P.curl.u.uVelocity, vel.read.attach(0)); blit(crl);
      P.vorticity.bind(); gl.uniform2f(P.vorticity.u.texelSize, vel.tx, vel.ty); gl.uniform1i(P.vorticity.u.uVelocity, vel.read.attach(0)); gl.uniform1i(P.vorticity.u.uCurl, crl.attach(1));
      gl.uniform1f(P.vorticity.u.curl, C.CURL); gl.uniform1f(P.vorticity.u.dt, dt); blit(vel.write); vel.swap();
      P.divergence.bind(); gl.uniform2f(P.divergence.u.texelSize, vel.tx, vel.ty); gl.uniform1i(P.divergence.u.uVelocity, vel.read.attach(0)); blit(div);
      P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, prs.read.attach(0)); gl.uniform1f(P.clear.u.value, C.PRESSURE); blit(prs.write); prs.swap();
      P.pressure.bind(); gl.uniform2f(P.pressure.u.texelSize, vel.tx, vel.ty); gl.uniform1i(P.pressure.u.uDivergence, div.attach(0));
      for (var i = 0; i < C.PRESSURE_IT; i++) { gl.uniform1i(P.pressure.u.uPressure, prs.read.attach(1)); blit(prs.write); prs.swap(); }
      P.gradient.bind(); gl.uniform2f(P.gradient.u.texelSize, vel.tx, vel.ty); gl.uniform1i(P.gradient.u.uPressure, prs.read.attach(0)); gl.uniform1i(P.gradient.u.uVelocity, vel.read.attach(1)); blit(vel.write); vel.swap();
      P.advection.bind(); gl.uniform2f(P.advection.u.texelSize, vel.tx, vel.ty);
      if (!linear) { gl.uniform2f(P.advection.u.dyeTexelSize, vel.tx, vel.ty); }
      var vid = vel.read.attach(0); gl.uniform1i(P.advection.u.uVelocity, vid); gl.uniform1i(P.advection.u.uSource, vid);
      gl.uniform1f(P.advection.u.dt, dt); gl.uniform1f(P.advection.u.dissipation, C.VEL_DISS); blit(vel.write); vel.swap();
      if (!linear) { gl.uniform2f(P.advection.u.dyeTexelSize, dye.tx, dye.ty); }
      gl.uniform1i(P.advection.u.uVelocity, vel.read.attach(0)); gl.uniform1i(P.advection.u.uSource, dye.read.attach(1));
      gl.uniform1f(P.advection.u.dissipation, C.DENS_DISS); blit(dye.write); dye.swap();
    }
    function render() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      P.display.bind(); gl.uniform2f(P.display.u.texelSize, 1 / gl.drawingBufferWidth, 1 / gl.drawingBufferHeight);
      gl.uniform1f(P.display.u.intensity, C.INTENSITY); gl.uniform1i(P.display.u.uTexture, dye.read.attach(0)); blit(null);
    }

    /* mouse peste hero: urmă slabă (pe ecrane tactile, doar mișcarea ambientală) */
    var ptr = { x: 0, y: 0, px: 0, py: 0, moved: false, on: false };
    hero.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') { return; }
      var r = canvas.getBoundingClientRect(); if (!r.width || !r.height) { return; }
      var x = (e.clientX - r.left) / r.width; var y = 1 - (e.clientY - r.top) / r.height;
      if (!ptr.on) { ptr.px = x; ptr.py = y; ptr.on = true; }
      ptr.x = x; ptr.y = y; ptr.moved = true;
    }, { passive: true });
    hero.addEventListener('pointerleave', function () { ptr.on = false; });

    var raf = 0; var last = 0; var nextAmb = 0; var clock = 0; var visible = false; var started = false;
    function frame(now) {
      raf = 0;
      var dt = Math.min((now - last) / 1000, 0.016666); last = now; clock += dt;
      if (resize()) { initFBOs(); }
      if (ptr.moved) {
        ptr.moved = false;
        var dx = ptr.x - ptr.px; var dy = ptr.y - ptr.py; ptr.px = ptr.x; ptr.py = ptr.y;
        var ar = canvas.width / canvas.height; if (ar < 1) { dx *= ar; } else { dy /= ar; }
        if (dx || dy) { splat(ptr.x, ptr.y, dx * C.FORCE, dy * C.FORCE, color(0.06)); }
      }
      if (clock >= nextAmb) { ambient(1); nextAmb = clock + 2.6 + Math.random() * 2.2; }
      step(dt); render();
      if (allowed()) { raf = window.requestAnimationFrame(frame); }
    }
    function allowed() { return visible && !reduced() && document.visibilityState === 'visible' && !document.documentElement.classList.contains('anim-off'); }
    function sync() {
      if (allowed() && !raf) {
        if (!started) { started = true; resize(); initFBOs(); ambient(3); }
        last = window.performance.now(); raf = window.requestAnimationFrame(frame);
      } else if (!allowed() && raf) { window.cancelAnimationFrame(raf); raf = 0; }
      if (reduced() && started) { canvas.classList.remove('is-on'); } else if (started) { canvas.classList.add('is-on'); }
    }
    document.addEventListener('visibilitychange', sync);
    if (mq && mq.addEventListener) { mq.addEventListener('change', sync); }
    if (window.MutationObserver) { new window.MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); }
    if ('IntersectionObserver' in window) {
      new window.IntersectionObserver(function (es) { visible = es[es.length - 1].isIntersecting; sync(); }, { threshold: 0.05 }).observe(hero);
    } else { visible = true; sync(); }
  }

  /* după primul paint: load, apoi un cadru liber (nu concurează cu LCP) */
  function later() {
    var go = function () { window.requestAnimationFrame(boot); };
    if ('requestIdleCallback' in window) { window.requestIdleCallback(go, { timeout: 900 }); } else { window.setTimeout(go, 250); }
  }
  if (document.readyState === 'complete') { later(); } else { window.addEventListener('load', later); }
}());
