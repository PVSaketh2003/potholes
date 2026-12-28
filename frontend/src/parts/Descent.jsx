import { useEffect, useRef } from 'react'
import * as THREE from 'three'

// The opening scene. A road seen from above with POTHOLES painted on it, where one O is a real hole.
// Scrolling drops the camera through the water and down past the layers the road is built from.

const FACE = '"Sofia Sans Extra Condensed Variable"'
const AREA = [12, 8] // the painted patch of road, in scene units
const WATER = -0.17, SHAFT = 2.4, FLOOR = -11.5

const COMMON = `
precision highp float;
uniform float uT;
float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vn(p); p=p*2.03+17.; a*=.5; } return s; }
vec3 sky(vec3 d){
  float u=clamp(d.y,0.,1.);
  vec3 c=mix(vec3(1.05,.58,.38),vec3(.42,.47,.66),smoothstep(0.,.45,u)); c=mix(c,vec3(.13,.22,.40),smoothstep(.35,1.,u));
  vec2 q=d.xz/(u+.25)*1.5+uT*.012; float k=smoothstep(.40,.72,fbm(q));
  return mix(c,mix(vec3(1.05,.74,.60),vec3(.52,.55,.70),smoothstep(.3,.7,fbm(q*2.1+3.))),k*.9);
}
vec3 finish(vec3 c){ c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); return pow(clamp(c,0.,1.),vec3(1./2.2)); }
`
const HOLE = `
uniform vec4 uHole;
float hd(vec2 p){ vec2 q=(p-uHole.xy)/uHole.zw; return length(q)+(vn(p*2.7+3.)-.5)*.30+(vn(p*8.)-.5)*.15+(vn(p*21.)-.5)*.06; }
float dip(vec2 p,float d){ return -(smoothstep(1.,.94,d)*.10+smoothstep(.98,.35,d)*.34)+(vn(p*9.)*.085+vn(p*24.)*.035)*smoothstep(1.,.8,d)-smoothstep(2.1,1.,d)*.03; }
float ht(vec2 p){ return dip(p,hd(p)); }
`
const ROAD_V = `${COMMON}${HOLE}
varying vec3 vW;
void main(){ vec3 p=position; p.y=ht(p.xz); vW=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`
const ROAD_F = `${COMMON}${HOLE}
varying vec3 vW; uniform sampler2D uD,uPaint,uSpray; uniform vec3 uSun; uniform vec2 uArea; uniform float uDim;
void main(){
  vec2 p=vW.xz; float d=hd(p), h0=dip(p,d); vec3 n=vec3(0.,1.,0.);
  if(d<2.2){ float e=.009; n=vec3((h0-ht(p+vec2(e,0.)))/e,1.,(h0-ht(p+vec2(0.,e)))/e); }
  vec2 uv=p/.95; float x=1./512.;
  vec3 t=texture2D(uD,uv).rgb; vec2 g=vec2(texture2D(uD,uv+vec2(x*1.5,0.)).r,texture2D(uD,uv+vec2(0.,x*1.5)).r)-t.r;
  vec2 u2=mat2(.8,-.6,.6,.8)*p/3.1; vec3 t2=texture2D(uD,u2).rgb;
  n.xz-=g*2.; n=normalize(n);
  float inside=smoothstep(1.03,.95,d), low=vn(p*.55+9.), mid=vn(p*3.1);
  vec3 alb=mix(vec3(.030,.034,.041),vec3(.155,.158,.165),t.g*.62+t2.g*.22)*(.72+.55*low); alb*=.55+.6*t.r;
  vec2 away=normalize(p-uHole.xy+1e-4); float ridge=abs(vn(away*2.6+p*.55+vn(p*5.)*.22+5.)-.5), crack=smoothstep(.022,.003,ridge)*smoothstep(2.7,1.,d)*(1.-inside);
  float worn=smoothstep(.26,.46,t.r*.55+mid*.34+low*.22-crack);
  float paint=texture2D(uPaint,p/uArea*vec2(1.,-1.)+.5).r*worn*(1.-inside)*smoothstep(1.,1.10,d);
  alb=mix(alb,vec3(.80,.78,.71)*(.72+.35*t.r)*(.85+.2*mid),paint);
  alb*=1.-crack*.86;
  vec3 earth=mix(vec3(.13,.095,.068),vec3(.32,.26,.20),t.g*.7+mid*.3); alb=mix(alb,mix(vec3(.03),earth,smoothstep(-.06,-.20,h0)),inside);
  vec4 s=texture2D(uSpray,p/uArea*vec2(1.,-1.)+.5); float ink=s.a*(.62+.5*t.r)*(1.-inside*.4);
  alb=mix(alb,vec3(1.,.035,.24),clamp(ink,0.,1.));
  vec3 L=normalize(uSun), V=normalize(cameraPosition-vW); float sh=1.;
  if(d<1.5){ vec3 q=vW+vec3(0.,.012,0.); for(int i=0;i<8;i++){ q+=L*.075; sh=min(sh,smoothstep(-.035,.02,q.y-ht(q.xz))); } }
  float wet=smoothstep(.42,.70,low*.75+mid*.25)*(1.-inside*.5)+.18; alb*=1.-.35*wet;
  float ndl=max(dot(n,L),0.); vec3 H=normalize(L+V);
  vec3 col=alb*(vec3(1.,.70,.46)*3.7*ndl*sh+vec3(.40,.50,.74)*1.15*(.55+.45*n.y)*mix(1.,.45,inside));
  col+=alb*vec3(1.,.04,.25)*ink*.55; // fluorescent paint gives back more light than it gets
  float F=.03+.97*pow(1.-max(dot(n,V),0.),5.);
  col+=vec3(1.,.74,.5)*pow(max(dot(n,H),0.),70.)*wet*sh*1.9*(1.-.7*paint); col+=sky(reflect(-V,normalize(mix(n,vec3(0.,1.,0.),.55))))*F*wet*.9;
  float r=length((p-vec2(0.,.4))/vec2(9.5,7.)); col*=mix(1.12,.34,smoothstep(.25,1.05,r))*uDim;
  gl_FragColor=vec4(finish(col),1.);
}`
const WATER_F = `${COMMON}${HOLE}
varying vec3 vW; uniform vec3 uSun; uniform vec4 uRip[8]; uniform float uDim;
vec2 ring(vec2 p,vec2 c,float age,float power){ vec2 v=p-c; float r=length(v)+1e-4, w=r-age*.42; return v/r*sin(w*62.)*exp(-abs(w)*15.)*exp(-age*1.9)*power; }
void main(){
  vec2 p=vW.xz; float deep=vW.y-ht(p); if(deep<0.) discard;
  vec2 g=vec2(vn(p*5.+uT*.5)-.5,vn(p*5.+40.-uT*.4)-.5)*.022;
  for(int k=0;k<2;k++){ float c=.42+.2*float(k), tt=uT*.42+float(k)*.5; vec2 q=p/c+float(k)*7.3, id=floor(q); for(int a=-1;a<=1;a++) for(int b=-1;b<=1;b++){ vec2 i=id+vec2(a,b); float ph=tt+h1(i), n=floor(ph); g+=ring(q*c,(i+.5+.7*(vec2(h1(i+n),h1(i-n+3.))-.5))*c,fract(ph)*2.4,.12*step(.45,h1(i+n*1.7))); } }
  for(int i=0;i<8;i++) if(uRip[i].w>0.) g+=ring(p,uRip[i].xy,uRip[i].z,uRip[i].w);
  vec3 n=normalize(vec3(-g.x,1.,-g.y)), V=normalize(cameraPosition-vW), R=reflect(-V,n); R.y=abs(R.y);
  float F=mix(.03+.97*pow(1.-max(dot(n,V),0.),5.),1.,.62);
  vec3 bed=mix(vec3(.21,.155,.10),vec3(.035,.05,.055),smoothstep(0.,.22,deep))*(.6+.6*vn(p*14.));
  vec3 col=mix(bed,sky(R),F)+vec3(1.,.8,.6)*pow(max(dot(R,normalize(uSun)),0.),240.)*5.;
  gl_FragColor=vec4(finish(col*uDim),smoothstep(0.,.022,deep));
}`
const WALL_F = `${COMMON}
varying vec3 vW; uniform sampler2D uD; uniform vec3 uTorch;
vec4 stones(vec2 p){ vec2 i=floor(p),f=fract(p); float a=9.,b=9.; vec2 at=vec2(0.),id=vec2(0.); for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 o=vec2(x,y),k=i+o; vec2 r=o+.5+.72*(vec2(h1(k),h1(k+19.7))-.5)-f; float m=dot(r,r)*(.75+.7*h1(k+5.)); if(m<a){ b=a; a=m; at=r; id=k; } else if(m<b) b=m; } return vec4(at,sqrt(b)-sqrt(a),h1(id+2.3)); }
void main(){
  float ang=atan(vW.x,-vW.z); vec2 s=vec2(ang*${SHAFT.toFixed(1)},vW.y);
  float y=vW.y+(vn(vec2(s.x*.9,3.))-.5)*.55+(vn(vec2(s.x*3.,8.))-.5)*.16;
  float k0=step(-3.2,y), k1=step(-5.9,y)*(1.-k0), k2=step(-8.3,y)*(1.-k0-k1), k3=step(-9.1,y)*(1.-k0-k1-k2), k4=1.-k0-k1-k2-k3;
  float scale=k0*7.+k1*3.6+k2*1.75+k3*6.5+k4*1.5;
  vec4 w=stones(s*scale+vn(s*scale*.7)*.35); float gap=smoothstep(.02,.20,w.z), shade=w.w;
  vec3 t=texture2D(uD,s*.9).rgb; vec2 q=vec2(texture2D(uD,s*.9+vec2(.003,0.)).r,texture2D(uD,s*.9+vec2(0.,.003)).r)-t.r;
  float rock=k4>.5?step(.80,shade)*gap:gap;
  vec3 stone=k0*mix(vec3(.045,.048,.055),vec3(.15,.15,.155),shade)+k1*mix(vec3(.07,.072,.08),vec3(.25,.24,.23),shade)+k2*mix(vec3(.20,.20,.21),vec3(.50,.44,.36),shade)+k3*mix(vec3(.46,.34,.19),vec3(.68,.55,.36),shade)+k4*mix(vec3(.36,.30,.25),vec3(.5,.42,.35),shade);
  float band=fbm(vec2(s.x*.5,s.y*4.)); vec3 clay=mix(vec3(.30,.105,.040),vec3(.60,.255,.095),band);
  vec3 grout=k0*vec3(.012)+k1*vec3(.016)+k2*vec3(.055,.045,.036)+k3*vec3(.33,.235,.12)+k4*clay;
  vec3 alb=mix(grout,stone*(.72+.5*t.g),rock)*(.75+.4*t.r);
  float edge=1.; for(int i=0;i<4;i++){ float l=i==0?-3.2:i==1?-5.9:i==2?-8.3:-9.1; edge*=mix(.35,1.,smoothstep(0.,.07,abs(y-l))); } alb*=edge;
  vec3 N0=-normalize(vec3(vW.x,0.,vW.z)), T=vec3(cos(ang),0.,sin(ang));
  vec2 b=-w.xy*rock*1.5*gap; b-=q*1.6; vec3 N=normalize(N0+T*b.x+vec3(0.,b.y,0.));
  float seep=smoothstep(.60,.78,vn(vec2(s.x*2.6,s.y*.22+4.)))*(1.-k4*.5); alb*=1.-.45*seep;
  vec3 Lv=uTorch-vW; float dist=length(Lv); vec3 L=Lv/dist,V=normalize(cameraPosition-vW);
  float fall=1./(.55+.42*dist*dist), nl=max(dot(N,L),0.);
  vec3 col=alb*vec3(1.,.86,.70)*nl*fall*2.7; col+=vec3(1.,.9,.8)*pow(max(dot(N,normalize(L+V)),0.),42.)*fall*(.07+seep*1.5);
  col+=alb*vec3(.42,.55,.85)*(.35+max(N.y,0.)*1.6)*exp(vW.y*.42)*1.1; col+=alb*vec3(.035,.04,.055);
  gl_FragColor=vec4(finish(col),1.);
}`

// Tileable asphalt: packed stones with rounded tops. Height, shade.
function stoneTexture() {
  const S = 512, C = 46, rnd = (i, j, k) => { const s = Math.sin(((i + C) % C) * 127.1 + ((j + C) % C) * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s) }
  const data = new Uint8Array(S * S * 4)
  for (let y = 0, o = 0; y < S; y++) for (let x = 0; x < S; x++, o += 4) {
    const u = (x / S) * C, v = (y / S) * C, i = Math.floor(u), j = Math.floor(v)
    let best = 9, shade = 0
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const dx = i + a + rnd(i + a, j + b, 1) - u, dy = j + b + rnd(i + a, j + b, 2) - v, m = Math.sqrt(dx * dx + dy * dy) / (0.55 + rnd(i + a, j + b, 3) * 0.75)
      if (m < best) { best = m; shade = rnd(i + a, j + b, 4) }
    }
    const h = Math.max(0, 1 - best * best)
    data[o] = 255 * Math.sqrt(h); data[o + 1] = 255 * (h > 0.05 ? shade * shade * 0.9 + 0.1 : 0.04); data[o + 2] = 128; data[o + 3] = 255
  }
  const t = new THREE.DataTexture(data, S, S)
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true
  return t
}

// Paints the word, leaving a space for the hole, and reports where the hole goes.
function layWord(tall) {
  const cv = document.createElement('canvas'); cv.width = 2048; cv.height = Math.round((2048 * AREA[1]) / AREA[0])
  const g = cv.getContext('2d'), px = 2048 / AREA[0]
  const lines = tall ? ['POT', 'H*LES'] : ['POTH*LES'], width = tall ? 4.7 : 8.3, height = tall ? 2.35 : 2.55, gapW = tall ? 0.98 : 1.12
  g.fillStyle = '#fff'; g.textBaseline = 'alphabetic'; g.font = `900 400px ${FACE}`
  const cap = g.measureText('H').actualBoundingBoxAscent
  let hole
  lines.forEach((line, row) => {
    const letters = [...line], w = letters.map((c) => (c === '*' ? 0 : g.measureText(c).width)), space = 0.05
    const natural = w.reduce((a, b) => a + b, 0), hasHole = line.includes('*')
    const target = (tall && !hasHole ? width * 0.62 : width) - (hasHole ? gapW : 0) - space * (letters.length - 1), sx = target / natural
    let x = tall && !hasHole ? -width / 2 : -width / 2
    const top = tall ? -2.75 + row * (height + 0.35) : -1.75
    letters.forEach((c, i) => {
      if (c === '*') { hole = [x + gapW / 2, top + height / 2, gapW / 2 + 0.05, height / 2 * 0.93]; x += gapW + space; return }
      g.save()
      g.translate((x + AREA[0] / 2) * px, (top + height + AREA[1] / 2) * px); g.scale(sx * px, (height * px) / cap); g.fillText(c, 0, 0)
      g.restore()
      x += w[i] * sx + space
    })
  })
  const t = new THREE.CanvasTexture(cv); t.anisotropy = 8
  return { texture: t, hole }
}

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const ease = (v) => v * v * (3 - 2 * v)
const mix = (a, b, t) => a + (b - a) * t
// Scene height to real depth, for a typical town road.
const DEPTHS = [[0, 0], [-3.2, 4], [-5.9, 10], [-8.3, 30], [-9.1, 60], [FLOOR, 100]]
export const LAYERS = ['Surface', 'Binder', 'Crushed stone', 'Sand and gravel', 'Soil']
function depthAt(y) {
  for (let i = 1; i < DEPTHS.length; i++) if (y >= DEPTHS[i][0]) { const [a, b] = [DEPTHS[i - 1], DEPTHS[i]]; return [mix(a[1], b[1], (a[0] - y) / (a[0] - b[0])), i - 1] }
  return [100, 4]
}

export default function Descent({ section, onDepth, onVeil, onReady, onFlat }) {
  const host = useRef(), out = useRef({}); out.current = { onDepth, onVeil, onReady, onFlat }

  useEffect(() => {
    const el = host.current, area = section.current
    let renderer, dead = false, cleanup = () => {}
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const begin = async () => {
      await document.fonts.load(`900 100px ${FACE}`, 'POTHLES').catch(() => {})
      if (dead) return
      try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true }) } catch { out.current.onFlat(); return } // no graphics card: keep the still picture
      let ratio = Math.min(devicePixelRatio, 1.75)
      renderer.setPixelRatio(ratio); renderer.setClearColor('#0c0d0f')
      const scene = new THREE.Scene(), top = new THREE.Group(), under = new THREE.Group(), camera = new THREE.PerspectiveCamera(38, 1, 0.02, 80)
      scene.add(top, under)
      let tall = el.clientWidth < el.clientHeight * 0.85, word = layWord(tall)

      const sprayCv = document.createElement('canvas'); sprayCv.width = 1536; sprayCv.height = 1024
      const sg = sprayCv.getContext('2d'), sprayTex = new THREE.CanvasTexture(sprayCv), detail = stoneTexture(), torch = new THREE.Vector3()
      const u = {
        uT: { value: 0 }, uHole: { value: new THREE.Vector4(...word.hole) }, uD: { value: detail }, uPaint: { value: word.texture }, uSpray: { value: sprayTex },
        uSun: { value: new THREE.Vector3(-0.72, 0.42, -0.55) }, uArea: { value: new THREE.Vector2(...AREA) }, uDim: { value: 1 },
        uRip: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uTorch: { value: torch },
      }
      // Dense where the hole is, sparse at the edges.
      const phone = Math.min(innerWidth, innerHeight) < 600, geo = new THREE.PlaneGeometry(2, 2, phone ? 220 : 340, phone ? 220 : 300), pos = geo.attributes.position
      const flat = Float32Array.from(pos.array), warp = (v) => Math.sign(v) * (Math.abs(v) * 1.5 + Math.abs(v) ** 5 * 16)
      const lay = () => { for (let i = 0; i < pos.count; i++) pos.setXYZ(i, warp(flat[i * 3]) + u.uHole.value.x, 0, -warp(flat[i * 3 + 1]) + u.uHole.value.y); pos.needsUpdate = true }
      lay()
      const road = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: u, vertexShader: ROAD_V, fragmentShader: ROAD_F })); road.frustumCulled = false
      const water = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
        uniforms: u, transparent: true, vertexShader: 'varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }', fragmentShader: WATER_F }))
      const place = () => { const h = u.uHole.value; water.position.set(h.x, WATER, h.y); water.scale.set(h.z * 1.35, 1, h.w * 1.3) }
      place(); top.add(road, water)

      // --- Below ground ---
      const wall = new THREE.Mesh(new THREE.CylinderGeometry(SHAFT, SHAFT, 17, 96, 1, true).translate(0, -6.5, 0), new THREE.ShaderMaterial({
        uniforms: u, side: THREE.BackSide, vertexShader: 'varying vec3 vW; void main(){ vW=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: WALL_F }))
      under.add(wall)
      const lamp = new THREE.PointLight('#ffe2c0', 7, 0, 1.7); under.add(lamp, new THREE.AmbientLight('#8294b8', 0.35))
      const yawAt = (y) => -0.9 + (y / FLOOR) * 2.5
      const onWall = (y, side, r) => { const a = yawAt(y) + side; return new THREE.Vector3(Math.sin(a) * r, y, -Math.cos(a) * r) }
      { // a water pipe through the stone, and roots in the soil
        const a = yawAt(-7.7) + 0.1, pipe = new THREE.Mesh(new THREE.TorusGeometry(SHAFT - 0.03, 0.17, 24, 160).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#2a66b8', roughness: 0.42 }))
        pipe.position.y = -7.75; under.add(pipe)
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.26, 28).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7d8388', roughness: 0.45, metalness: 0.7 }))
        collar.position.copy(onWall(-7.75, 0.1, SHAFT - 0.03)); collar.rotation.y = -a; under.add(collar)
        const bark = new THREE.MeshStandardMaterial({ color: '#6b4a30', roughness: 0.95 })
        let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
        for (let i = 0; i < 15; i++) {
          let y = -9.4 - rnd() * 1.6, side = -0.85 + rnd() * 1.8; const pts = [onWall(y, side, SHAFT + 0.1)]
          for (let k = 0; k < 6; k++) { y -= 0.1 + rnd() * 0.22; side += (rnd() - 0.5) * 0.24; pts.push(onWall(y, side, SHAFT - 0.05 - rnd() * 0.22 * Math.sin(((k + 1) / 7) * 3.14))) }
          under.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.014 + rnd() * 0.032, 7), bark))
        }
      }
      const drops = new Float32Array(150 * 3); for (let i = 0; i < 150; i++) drops.set([(Math.random() - 0.5) * 3.6, -Math.random() * 14, (Math.random() - 0.5) * 3.6], i * 3)
      const dropGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(drops, 3))
      under.add(new THREE.Points(dropGeo, new THREE.PointsMaterial({ color: '#dfe9ff', size: 0.018, transparent: true, opacity: 0.65, depthWrite: false })))

      // --- Spray can ---
      const puff = (x, z, r = 0.07, a = 1) => {
        const s = sprayCv.width / AREA[0], X = (x + AREA[0] / 2) * s, Y = (z + AREA[1] / 2) * s, R = r * s, gr = sg.createRadialGradient(X, Y, 0, X, Y, R)
        gr.addColorStop(0, `rgba(255,40,130,${0.42 * a})`); gr.addColorStop(0.55, `rgba(255,40,130,${0.2 * a})`); gr.addColorStop(1, 'rgba(255,40,130,0)')
        sg.fillStyle = gr; sg.fillRect(X - R, Y - R, R * 2, R * 2); sg.fillStyle = `rgba(255,40,130,${0.6 * a})`
        for (let i = 0; i < 5; i++) { const t = Math.random() * 6.28, q = R * (0.6 + Math.random() * 1.1); sg.fillRect(X + Math.cos(t) * q, Y + Math.sin(t) * q, 1.5, 1.5) }
        sprayTex.needsUpdate = true
      }
      let ringDone = 0
      const ringTo = (k) => { // the crew's mark around the hole, drawn once as the page opens
        const h = u.uHole.value, steps = 230
        for (; ringDone < k * steps; ringDone++) {
          const t = ringDone / steps, a = -2.2 + t * 6.75, wob = 1 + Math.sin(a * 2.3) * 0.035 + t * 0.03
          puff(h.x + Math.cos(a) * (h.z + 0.30) * wob, h.y + Math.sin(a) * (h.w + 0.26) * wob, 0.075)
        }
      }
      const ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3(), mouse = new THREE.Vector2()
      let spraying = false, last = null, nextRip = 0, lastRip = 0, below = false
      const aim = (e) => { const b = el.getBoundingClientRect(); mouse.set(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2); ray.setFromCamera(mouse, camera); return ray.ray.intersectPlane(ground, hit) }
      const ripple = (x, z, w) => { u.uRip.value[nextRip].set(x, z, 0.001, w); nextRip = (nextRip + 1) % 8 }
      const down = (e) => { if (below || e.button || e.target.closest('a,button,input,dialog,form') || !aim(e)) return; if (e.pointerType === 'mouse') { spraying = true; e.preventDefault() } last = hit.clone(); puff(hit.x, hit.z, 0.12, 1.3); ripple(hit.x, hit.z, 0.5) }
      const move = (e) => {
        if (!aim(e) || below) return
        if (e.timeStamp - lastRip > 130) { lastRip = e.timeStamp; ripple(hit.x, hit.z, 0.24) }
        if (!spraying) return
        const n = Math.max(1, Math.ceil(last.distanceTo(hit) / 0.03)); for (let i = 1; i <= n; i++) puff(mix(last.x, hit.x, i / n), mix(last.z, hit.z, i / n), 0.09)
        last.copy(hit)
      }
      const up = () => { spraying = false }
      area.addEventListener('pointerdown', down); addEventListener('pointermove', move, { passive: true }); addEventListener('pointerup', up)

      const resize = () => {
        const W = el.clientWidth, H = el.clientHeight
        if (!W || !H) return
        renderer.setSize(W, H, false); camera.aspect = W / H
        const now = W < H * 0.85
        if (now !== tall) { tall = now; word.texture.dispose(); word = layWord(tall); u.uPaint.value = word.texture; u.uHole.value.set(...word.hole); lay(); place(); sg.clearRect(0, 0, sprayCv.width, sprayCv.height); ringDone = 0; ringTo(1) }
      }
      const ro = new ResizeObserver(resize); ro.observe(el); resize()

      let seen = true, s = null, before = performance.now(), slow = 0, began = 0, count = 0, heavy = 0
      const io = new IntersectionObserver(([x]) => { seen = x.isIntersecting }); io.observe(area)
      const from = new THREE.Vector3(), to = new THREE.Vector3(), look = new THREE.Vector3(), over = new THREE.Vector3()
      const frame = (now) => {
        if (!seen) { before = now; return }
        const dt = Math.min((now - before) / 1000, 0.1); before = now
        const H = el.clientHeight, at = (-area.getBoundingClientRect().top / H) * 100 // in hundredths of a screen
        // With reduced motion there is no dive: cut straight from layer to layer.
        const goal = !still ? at : at < 120 ? 0 : 205 + 110 * Math.max(0, Math.min(3, Math.round((at - 205) / 110)))
        s = s === null || still ? goal : s + (goal - s) * (1 - Math.exp(-dt * 9)); began ||= now
        u.uT.value = still ? 4 : now / 1000
        for (const r of u.uRip.value) if (r.w) { r.z += dt; if (r.z > 2.6) r.w = 0 }
        if (ringDone < 230) ringTo(still ? 1 : clamp((now - began - 700) / 1500))

        const h = u.uHole.value, dive = clamp((s - 15) / 108)
        below = s > 123; top.visible = !below; under.visible = below
        if (!below) {
          const wide = tall ? 5.5 : 9.5, fov = tall ? 46 : 38, k = Math.tan((fov / 2) * (Math.PI / 180)), dist = Math.min(wide / (2 * k * camera.aspect), tall ? 17 : 15), pitch = 1.02
          camera.fov = fov
          to.set(mouse.x * 0.12, 0, tall ? 1.35 : 0.72); from.set(to.x + mouse.x * 0.35, Math.sin(pitch) * dist, to.z + Math.cos(pitch) * dist - mouse.y * 0.15)
          const e = ease(clamp(dive * 1.15)), fallIn = dive ** 2.2
          over.set(h.x, mix(from.y, WATER + 0.03, fallIn), mix(from.z, h.y + 0.04, e)); over.x = mix(from.x, h.x, e)
          camera.position.copy(over); look.lerpVectors(to, water.position, ease(clamp(dive * 2.2))); camera.up.set(0, 1, 0); camera.lookAt(look)
          u.uDim.value = 1
        } else {
          const y = mix(0.4, FLOOR, clamp((s - 123) / 477)), a = yawAt(y); camera.fov = tall ? 58 : 45
          camera.position.set(-Math.sin(a) * 1.35, y + 0.25, Math.cos(a) * 1.35); look.set(Math.sin(a), y + 0.05, -Math.cos(a)); camera.up.set(0, 1, 0); camera.lookAt(look)
          const reach = tall ? 0.55 : 1.25, sway = tall || still ? 0 : Math.sin(now / 1900) * 0.12
          torch.set(mouse.x * reach + sway + (tall ? 0 : 0.35), mouse.y * 0.95 + 0.1, -1.35).applyQuaternion(camera.quaternion).add(camera.position); lamp.position.copy(torch)
          for (let i = 1; i < drops.length && !still; i += 3) { drops[i] -= dt * (2.4 + (i % 7) * 0.3); if (drops[i] < y - 4) drops[i] = y + 4 } dropGeo.attributes.position.needsUpdate = true
          out.current.onDepth(...depthAt(y))
        }
        out.current.onVeil(Math.max(clamp((s - 104) / 17) * (s <= 123 ? 1 : clamp((139 - s) / 14)), 0), clamp((s - 572) / 26), below)
        camera.updateProjectionMatrix(); renderer.render(scene, camera)
        if (++count === 2) out.current.onReady()
        if (count > 2 && count < 60 && dt >= 0.1 && ++heavy === 8) { out.current.onFlat(); out.current.onVeil(0, 0, false); cleanup(); return } // far too slow: the still picture is better
        // Keep it smooth on slower machines by drawing fewer pixels.
        if (count > 40) { slow = slow * 0.95 + (dt > 0.024 ? 1 : 0) * 0.05; if (slow > 0.6 && ratio > 0.8) { ratio = Math.max(0.75, ratio * 0.8); renderer.setPixelRatio(ratio); resize(); slow = 0 } }
      }
      renderer.domElement.setAttribute('aria-hidden', 'true'); el.appendChild(renderer.domElement); renderer.setAnimationLoop(frame)
      cleanup = () => {
        renderer.setAnimationLoop(null); ro.disconnect(); io.disconnect(); area.removeEventListener('pointerdown', down); removeEventListener('pointermove', move); removeEventListener('pointerup', up)
        scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.() }); [detail, sprayTex, word.texture].forEach((t) => t.dispose()); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()
      }
    }
    begin()
    return () => { dead = true; cleanup() }
  }, [section])
  return <div ref={host} className="gl" />
}
