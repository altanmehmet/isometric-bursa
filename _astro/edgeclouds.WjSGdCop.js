var e=`#dfe4ed`,t=[14,15,18],n=.25,r=.5,i=1600,a=33,o=`#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`,s=e=>`#version 300 es
precision highp float;
uniform vec2 uRes;       // buffer px
uniform float uScale;    // device px per buffer px
uniform float uK;        // device px per art px
uniform vec2 uT;         // device px = art px * uK + uT
uniform vec2 uCentre;    // the screen's centre (art px): parallax is about it
uniform mat2 uInv;       // art px -> ground metres (east, north)
uniform vec2 uUp;        // art px per metre of altitude
uniform vec4 uMask;      // the distance texture's top left and size (art px)
uniform sampler2D uSd;   // signed distance to the map's edge (km)
uniform vec2 uLight;     // towards the light, ground direction (unit)
uniform float uTime;
out vec4 o;

vec2 hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
// an octave fades to its mean once a pixel covers more than a quarter of its wavelength (lod: pixel size in p units)
float fade(float lod) { return 1. - smoothstep(.2, .5, lod); }
float fbm(vec2 p, float lod, int n) {
  float f = 0., a = .5, s = 0.;
  mat2 r = mat2(.8, .6, -.6, .8);
  for (int i = 0; i < 7; i++) { if (i >= n) break; f += a * mix(.5, vn(p), fade(lod)); s += a; p = r * p * 2.03 + 7.1; lod *= 2.03; a *= .5; }
  return f / s;
}
float worley(vec2 p) {
  vec2 i = floor(p), f = fract(p); float d = 1.5;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y); d = min(d, length(g + hash2(i + g) - f)); }
  return d;
}
// round billows: inverted cellular noise, up to three sizes
float billows(vec2 p, float lod, int n) {
  float f = 0., a = .55, s = 0.;
  for (int i = 0; i < 3; i++) { if (i >= n) break; f += a * mix(.55, 1. - worley(p), fade(lod * .5)); s += a; p = p * 2.31 + 3.7; lod *= 2.31; a *= .6; }
  return f / s;
}
// a cloud field's height at p (layer units): warped broad masses with billows on them
float field(vec2 p, float lod, float puff, int n) {
  vec2 w = p + .45 * (vec2(vn(p * .6 + uTime * .004), vn(p * .6 + vec2(5.2, 1.3) - uTime * .004)) - .5);
  return fbm(w, lod, n + 1) + (billows(w * 2.2, lod * 2.2, n - 1) - .55) * puff * .7; // broad masses shape it, billows dress it
}
float sdAt(vec2 art) { return texture(uSd, (art - uMask.xy) / uMask.zw).r * 1000.; }

// a cloud layer: altitude (m), feature size (m), parallax (share), billows vs broad masses, crispness 0…1, wind (m/s);
// coverage: AMOUNT until the distance to the edge passes FROM, none from TO (+ on the map); with an inner rim,
// none further out than INFROM, full from INTO; SEED makes its banks and gaps its own
// haze: washed towards the fog (lower, further); streak: drawn out along the wind; opacity: at its thickest;
// strays: coverage everywhere else (stray clouds over the map); shadow: how dark its shade on the map (0: none, not computed)
struct Layer { float alt, size, par, puff, crisp; vec2 wind; float amount, from, to, inFrom, inTo, seed, haze, streak, opacity, strays, shadow; };

float coverage(Layer L, float sd, vec2 q) {
  float v = vn(q / 16000. + L.seed) * .65 + vn(q / 6000. + L.seed * 2.7) * .35; // banks and gaps
  return max(L.amount * (1. - smoothstep(L.from, L.to, sd)) * smoothstep(L.inFrom, L.inTo, sd), L.strays) * (.45 + 1.1 * v);
}
// where a layer has no coverage at all, it is skipped (most of the screen for most layers)
bool none(Layer L, float sd) { return L.strays <= 0. && (sd >= L.to || sd <= L.inFrom); }
float threshold(float cov) { return mix(.7, .36, clamp(cov, 0., 1.)); }

// one cloud layer over this pixel: premultiplied colour; shade: its density where it shadows the ground under the pixel
vec4 layer(vec2 art, float mpp, Layer L, float onMap, out float shade) {
  shade = 0.;
  // the ground's shadow: the cloud up-light of the ground under this pixel, coarse
  float lod = mpp / L.size;
  if (L.shadow > 0. && onMap > .01) {
    vec2 os = uLight * L.alt * 1.1, qs = uInv * art + os;
    float sds = sdAt(art + inverse(uInv) * os);
    if (!none(L, sds)) {
      float ts = threshold(coverage(L, sds, qs));
      shade = smoothstep(ts, ts + .25, field((qs - L.wind * uTime) / L.size, lod, L.puff, 2)) * L.shadow;
    }
  }
  vec2 a = uCentre + (art - uCentre) / (1. + L.par);
  vec2 g = a - uUp * L.alt;                       // the ground under the cloud
  vec2 q = uInv * g;                              // metres
  vec2 p = (q - L.wind * uTime) / L.size, wd = normalize(L.wind);
  if (L.streak > 0.) p = vec2(dot(p, wd) * (1. - L.streak), dot(p, vec2(-wd.y, wd.x)));
  float sd = sdAt(g);
  if (none(L, sd)) return vec4(0.);
  float t = threshold(coverage(L, sd, q));
  // octaves down to a few px (capped: cost), edges a little firmer close up
  float w = mix(.22, .1, L.crisp) * mix(1., .6, smoothstep(.004, .0004, lod));
  int n = clamp(int(log2(.45 / lod) / 1.02), 3, 6);
  float h = field(p, lod, L.puff, n);
  float dens = smoothstep(t, t + w, h), thick = clamp((h - t) / .3, 0., 1.);
  if (dens <= 0.) return vec4(0.);
  // light: denser towards the light is in shade
  // at three scales: the heap, the billow, and the finest detail on screen (so close up the relief stays sharp)
  // (the finest only zoomed in, where it shows)
  float ef = max(lod * 3., .004);
  float h1 = field(p + uLight * .05, lod, L.puff, n - 2), h2 = field(p + uLight * .13, lod, L.puff, 2);
  float occ = (h1 - h) * .9 + (h2 - h) * .5; // signed: facing the light brightens
  if (ef < .03) occ += (field(p + uLight * ef, lod, L.puff, n) - h) * (.05 / ef) * .45 * smoothstep(.03, .006, ef);
  float lit = clamp(.82 - occ * mix(2.6, 3.6, L.crisp) + thick * .2, .4, 1.);
  vec3 col = mix(mix(vec3(.74, .78, .86), vec3(1., 1., .99), lit), vec3(.875, .896, .929), L.haze);
  float al = dens * (mix(.5, .78, L.crisp) + mix(.5, .22, L.crisp) * thick) * L.opacity; // thin edges see-through
  return vec4(col * al, al);
}

void main() {
  vec2 dev = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) * uScale;
  vec2 art = (dev - uT) / uK;
  float mpp = uScale / uK * ${n.toFixed(3)};   // metres per buffer px
  vec2 q = uInv * art;
  float sd = sdAt(art);
  // fog on the ground: opaque over the dark rim, wisps a few hundred metres onto the map
  float fw = fbm(q / 2600. + 1.7, mpp / 2600., 4);
  float fog = max((1. - smoothstep(${e?`0., 400., sd + (fw - .5) * 400.`:`80., 900., sd + (fw - .5) * 800.`})) * (.85 + .15 * fw), 1. - smoothstep(100., 300., sd));
  vec4 c = vec4(vec3(.875, .896, .929) * fog, fog);
  const float NONE = -1e6;
  float sh1, sh2, sh3, sh4, onMap = 1. - fog;
  // a low deck of small cells far out; the bank on the edge, crisp, reaching onto the map; big heaps above the sea
  vec4 s = layer(art, mpp, Layer(300., 2400., .01, .62, 0., vec2(1.2, .45), .72, -2500., ${e?`100.`:`300.`}, NONE, NONE + 1., 3.1, .35, 0., 1., 0., 0.), onMap, sh1);
  vec4 e = layer(art, mpp, Layer(650., 2300., .022, .6, 1., vec2(1.6, .6), .95, ${e?`-400., 250.`:`600., 2300.`}, -5000., -2200., 11.3, .08, 0., 1., ${e?`0.`:`.05`}, .26), onMap, sh2);
  vec4 u = layer(art, mpp, Layer(1200., 5200., .04, .5, .3, vec2(2., .75), .7, -5000., -800., NONE, NONE + 1., 7.7, 0., 0., 1., 0., .15), onMap, sh3);
  // thin streaks high above, over the sea and here and there over the map
  vec4 v = layer(art, mpp, Layer(2500., 7000., .07, 0., 0., vec2(4., 1.5), .62, -1500., ${e?`150.`:`4000.`}, NONE, NONE + 1., 19.9, 0., .65, .42, 0., 0.), onMap, sh4);
  // shade on the map (not on the fog), under the clouds
  float shade = clamp(sh2 + sh3, 0., .32) * onMap;
  c = vec4(c.rgb * (1. - shade) + vec3(.1, .13, .24) * shade, c.a + shade * (1. - c.a));
  c = s + c * (1. - s.a);
  c = e + c * (1. - e.a);
  c = u + c * (1. - u.a);
  c = v + c * (1. - v.a);
  o = c;
}`;function c(e,t,n){let r=new Float32Array(t*n);for(let i=0;i<t*n;i++)r[i]=e[i]?1e9:0;let i=Math.SQRT2;for(let e=0;e<n;e++)for(let n=0;n<t;n++){let a=e*t+n;if(!r[a])continue;let o=r[a];n>0&&(o=Math.min(o,r[a-1]+1)),e>0&&(o=Math.min(o,r[a-t]+1),n>0&&(o=Math.min(o,r[a-t-1]+i)),n<t-1&&(o=Math.min(o,r[a-t+1]+i))),r[a]=o}for(let e=n-1;e>=0;e--)for(let a=t-1;a>=0;a--){let o=e*t+a;if(!r[o])continue;let s=r[o];a<t-1&&(s=Math.min(s,r[o+1]+1)),e<n-1&&(s=Math.min(s,r[o+t]+1),a<t-1&&(s=Math.min(s,r[o+t+1]+i)),a>0&&(s=Math.min(s,r[o+t-1]+i))),r[o]=s}return r}function l(e,t,n){let r=new Uint8Array(t*n),i=[];for(let e=0;e<t;e++)i.push(e,(n-1)*t+e);for(let e=0;e<n;e++)i.push(e*t,e*t+t-1);for(;i.length;){let a=i.pop();if(r[a]||e[a])continue;r[a]=1;let o=a%t,s=a/t|0;o>0&&i.push(a-1),o<t-1&&i.push(a+1),s>0&&i.push(a-t),s<n-1&&i.push(a+t)}for(let i=0;i<t*n;i++)!e[i]&&!r[i]&&(e[i]=1)}var u=(e,t,n)=>{let r=Math.min(1,Math.max(0,(n-e)/(t-e)));return r*r*(3-2*r)},d=class d{at=[0,0,1,0,0];canvas=document.createElement(`canvas`);gl=null;u={};inv=[1,0,0,1];up=[0,0];light=[0,1];fog=null;t=0;last={view:``,at:0};static async create(e,r,i,a=!1){let o=new d,s=e.map(e=>e.x),u=e.map(e=>e.y),f=Math.min(...s),p=Math.min(...u),m=r/256,h=m*n,g=Math.ceil(9e3/h),_=(Math.max(...s)-f+1)*256+2*g,v=(Math.max(...u)-p+1)*256+2*g,y=document.createElement(`canvas`);y.width=_,y.height=v;let b=y.getContext(`2d`,{willReadFrequently:!0});await Promise.all(e.map(async e=>{let t=await createImageBitmap(await(await fetch(e.url)).blob());b.drawImage(t,g+(e.x-f)*256,g+(e.y-p)*256,256,256)}));let x=b.getImageData(0,0,_,v).data,S=new Uint8Array(_*v),C=new Uint8Array(_*v);for(let e=0;e<_*v;e++){let n=Math.max(Math.abs(x[e*4]-t[0]),Math.abs(x[e*4+1]-t[1]),Math.abs(x[e*4+2]-t[2]));S[e]=+(x[e*4+3]>128&&n>48),C[e]=1-S[e]}if(a){l(S,_,v);for(let e=0;e<_*v;e++)C[e]=1-S[e]}let w=c(S,_,v),T=c(C,_,v),E=new Float32Array(_*v);for(let e=0;e<_*v;e++)E[e]=(S[e]?w[e]:-T[e])*h/1e3;o.at=[f*r-g*m,p*r-g*m,m,_,v];let[[D,O,k],[A,j,M]]=i,N=D*j-O*A;o.inv=[j/N,-A/N,-O/N,D/N],o.up=[k,M];let P=(j*-.6-O*-1)/N,F=(-A*-.6+D*-1)/N,I=Math.hypot(P,F);return o.light=[P/I,F/I],o.initGl(E,_,v,a)||(o.fog=o.fogCanvas(E,_,v)),o}initGl(e,t,n,r){let i=this.canvas.getContext(`webgl2`,{premultipliedAlpha:!0,antialias:!1,preserveDrawingBuffer:!0});if(!i)return!1;let a=(e,t)=>{let n=i.createShader(e);return i.shaderSource(n,t),i.compileShader(n),i.getShaderParameter(n,i.COMPILE_STATUS)?n:(console.warn(`edge clouds:`,i.getShaderInfoLog(n)),null)},c=a(i.VERTEX_SHADER,o),l=a(i.FRAGMENT_SHADER,s(r));if(!c||!l)return!1;let u=i.createProgram();if(i.attachShader(u,c),i.attachShader(u,l),i.linkProgram(u),!i.getProgramParameter(u,i.LINK_STATUS))return console.warn(`edge clouds:`,i.getProgramInfoLog(u)),!1;i.useProgram(u),i.bindBuffer(i.ARRAY_BUFFER,i.createBuffer()),i.bufferData(i.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),i.STATIC_DRAW);let d=i.getAttribLocation(u,`p`);i.enableVertexAttribArray(d),i.vertexAttribPointer(d,2,i.FLOAT,!1,0,0);let f=i.createTexture();i.bindTexture(i.TEXTURE_2D,f),i.pixelStorei(i.UNPACK_ALIGNMENT,1),i.texImage2D(i.TEXTURE_2D,0,i.R16F,t,n,0,i.RED,i.FLOAT,e),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MIN_FILTER,i.LINEAR),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MAG_FILTER,i.LINEAR),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_S,i.CLAMP_TO_EDGE),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_T,i.CLAMP_TO_EDGE);for(let e of[`uRes`,`uScale`,`uK`,`uT`,`uCentre`,`uInv`,`uUp`,`uMask`,`uSd`,`uLight`,`uTime`])this.u[e]=i.getUniformLocation(u,e);return i.uniform1i(this.u.uSd,0),this.gl=i,!0}fogCanvas(e,t,n){let r=new ImageData(t,n);for(let i=0;i<t*n;i++)r.data[i*4]=231,r.data[i*4+1]=235,r.data[i*4+2]=241,r.data[i*4+3]=Math.round(255*(1-u(.15,.8,e[i])));let i=document.createElement(`canvas`);return i.width=t,i.height=n,i.getContext(`2d`).putImageData(r,0,0),i}draw(t,n,o,s,c,l,d,f){this.t+=f;let[p,m,h,g,_]=this.at,v=this.gl;if(!v){t.fillStyle=e,t.fillRect(0,0,c,l),this.fog&&t.drawImage(this.fog,p*n+o,m*n+s,g*h*n,_*h*n);return}let y=r+.25*u(.02,.12,d),b=Math.max(1/y,Math.max(c,l)/i),x=Math.ceil(c/b),S=Math.ceil(l/b),C=`${n} ${o} ${s} ${c} ${l}`,w=performance.now();if(t.imageSmoothingEnabled=!0,C===this.last.view&&w-this.last.at<a)return void t.drawImage(this.canvas,0,0,c,l);this.last={view:C,at:w},(this.canvas.width!==x||this.canvas.height!==S)&&(this.canvas.width=x,this.canvas.height=S),v.viewport(0,0,x,S),v.uniform2f(this.u.uRes,x,S),v.uniform1f(this.u.uScale,b),v.uniform1f(this.u.uK,n),v.uniform2f(this.u.uT,o,s),v.uniform2f(this.u.uCentre,(c/2-o)/n,(l/2-s)/n),v.uniformMatrix2fv(this.u.uInv,!1,this.inv),v.uniform2f(this.u.uUp,this.up[0],this.up[1]),v.uniform4f(this.u.uMask,p,m,g*h,_*h),v.uniform2f(this.u.uLight,this.light[0],this.light[1]),v.uniform1f(this.u.uTime,this.t),v.clearColor(0,0,0,0),v.clear(v.COLOR_BUFFER_BIT),v.drawArrays(v.TRIANGLES,0,3),t.drawImage(this.canvas,0,0,c,l)}};export{d as EdgeClouds,e as SKY};