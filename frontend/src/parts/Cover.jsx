import { useEffect, useRef } from 'react'
import * as THREE from 'three'

const FACE = '"Sofia Sans Extra Condensed Variable"'

// The cover as a height map: white stands proud, black is recessed.
function casting() {
  const S = 1536, c = S / 2, cv = document.createElement('canvas'); cv.width = cv.height = S
  const g = cv.getContext('2d'), disc = (r, v) => { g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.arc(c, c, r, 0, 7); g.fill() }
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S)
  disc(760, 150); disc(728, 40); disc(716, 150); disc(700, 96); disc(560, 165); disc(546, 90)
  g.save(); g.beginPath(); g.arc(c, c, 532, 0, 7); g.clip()
  g.fillStyle = '#c8c8c8'
  for (let y = -13; y <= 13; y++) for (let x = -13; x <= 13; x++) { // raised tread
    const X = c + x * 46 + (y & 1 ? 23 : 0), Y = c + y * 40
    if (Math.abs(Y - c) > 218) { g.save(); g.translate(X, Y); g.rotate((x + y) & 1 ? 0.785 : -0.785); g.beginPath(); g.roundRect(-17, -6, 34, 12, 5); g.fill(); g.restore() }
  }
  g.fillStyle = '#a5a5a5'; g.fillRect(0, c - 208, S, 12); g.fillRect(0, c + 196, S, 12)
  g.restore()
  g.fillStyle = '#e6e6e6'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'
  const fit = (t, y, h, w) => { g.save(); g.font = `900 300px ${FACE}`; const m = g.measureText(t); g.translate(c, y); g.scale(w / m.width, h / g.measureText('H').actualBoundingBoxAscent); g.fillText(t, 0, 0); g.restore() }
  fit('PV SAIRAM', c - 14, 158, 900); fit('SAKETH', c + 178, 158, 900)
  const arc = (t, r, mid, flip) => {
    g.font = `800 104px ${FACE}`; g.letterSpacing = '0px'
    const w = [...t].map((ch) => g.measureText(ch).width + 13), total = w.reduce((a, b) => a + b, 0); let a = mid - ((flip ? -1 : 1) * total) / 2 / r
    ;[...t].forEach((ch, i) => { a += ((flip ? -1 : 1) * w[i]) / 2 / r; g.save(); g.translate(c + Math.cos(a) * r, c + Math.sin(a) * r); g.rotate(a + (flip ? -Math.PI / 2 : Math.PI / 2)); g.fillText(ch, 0, 0); g.restore(); a += ((flip ? -1 : 1) * w[i]) / 2 / r })
  }
  arc('DESIGNED AND BUILT BY', 594, -Math.PI / 2); arc('POTHOLES 2026', 666, Math.PI / 2, true)
  for (const a of [0, Math.PI]) { g.save(); g.translate(c + Math.cos(a) * 630, c); g.fillStyle = '#000'; g.beginPath(); g.roundRect(-24, -52, 48, 104, 24); g.fill(); g.restore() }
  const soft = document.createElement('canvas'); soft.width = soft.height = S; const b = soft.getContext('2d'); b.filter = 'blur(2.6px)'; b.drawImage(cv, 0, 0)
  return soft
}

const FRAG = `precision highp float; varying vec2 vUv; uniform sampler2D uH; uniform vec2 uM; uniform float uT,uA;
float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*vn(p); p=p*2.03+17.; a*=.5; } return s; }
float H(vec2 u){ return texture2D(uH,u).r+fbm(u*70.)*.05+vn(u*340.)*.022; }
void main(){
  vec2 c=vUv-.5; float r=length(c)*2.; if(r>.992) discard; mat2 m=mat2(cos(uA),-sin(uA),sin(uA),cos(uA)); vec2 u=m*c+.5; float e=.0011;
  float h=H(u); vec3 n=vec3((h-H(u+vec2(e,0.)))/e,(h-H(u+vec2(0.,e)))/e,0.)*.020; n.xy=n.xy*m; n=normalize(vec3(n.xy,1.));
  float base=texture2D(uH,u).r, rust=smoothstep(.40,.72,fbm(u*7.+3.))*smoothstep(.78,.30,base), polish=smoothstep(.52,.85,base);
  vec3 alb=mix(vec3(.062,.066,.074),vec3(.20,.205,.215),polish); alb=mix(alb,vec3(.27,.105,.035)*(.6+.8*fbm(u*40.)),rust*.85);
  vec3 P=vec3(c*2.,0.), L=vec3(uM,.62)-P; float d2=dot(L,L); L/=sqrt(d2); vec3 V=vec3(0.,0.,1.), Hh=normalize(L+V);
  float nl=max(dot(n,L),0.), sp=pow(max(dot(n,Hh),0.),mix(14.,60.,polish));
  vec3 K=normalize(vec3(-.6,.7,.55)); vec3 col=alb*(vec3(1.,.84,.66)*nl*2.7/(.35+d2)+vec3(.42,.52,.80)*max(dot(n,K),0.)*.75+.05);
  col+=vec3(1.,.86,.7)*sp*(.25+polish*1.1)*(1.-rust*.7)*1.1/(.35+d2)+vec3(.5,.62,.95)*pow(max(dot(n,normalize(K+V)),0.),34.)*.22*polish;
  col*=smoothstep(.992,.955,r)*.5+.5; col=(col*(2.51*col+.03))/(col*(2.43*col+.59)+.14);
  gl_FragColor=vec4(pow(clamp(col,0.,1.),vec3(1./2.2)),smoothstep(.992,.988,r));
}`

// A cast-iron manhole cover, lit by the pointer.
export default function Cover() {
  const host = useRef()
  useEffect(() => {
    const el = host.current
    let dead = false, stop = () => {}
    document.fonts.load(`900 100px ${FACE}`, 'PVSAIRMKETH').catch(() => {}).then(() => {
      if (dead) return
      let renderer
      try { renderer = new THREE.WebGLRenderer({ alpha: true }) } catch { return }
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); el.appendChild(renderer.domElement)
      const tex = new THREE.CanvasTexture(casting()); tex.anisotropy = 8
      const u = { uH: { value: tex }, uM: { value: new THREE.Vector2(-0.4, 0.6) }, uT: { value: 0 }, uA: { value: 0 } }
      const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: u, transparent: true, fragmentShader: FRAG, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }' }))
      scene.add(quad)
      const goal = new THREE.Vector2(-0.4, 0.6), still = matchMedia('(prefers-reduced-motion: reduce)').matches; let moved = 0, seen = true
      const move = (e) => { const b = el.getBoundingClientRect(); goal.set(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2).clampLength(0, 1.5); moved = performance.now() }
      addEventListener('pointermove', move, { passive: true })
      const ro = new ResizeObserver(() => renderer.setSize(el.clientWidth, el.clientHeight, false)); ro.observe(el)
      const io = new IntersectionObserver(([x]) => { seen = x.isIntersecting }); io.observe(el)
      renderer.setAnimationLoop((now) => {
        if (!seen) return
        if (!still && now - moved > 2500) goal.set(Math.cos(now / 1500) * 0.75, Math.sin(now / 1100) * 0.6)
        u.uM.value.lerp(goal, 0.09)
        const b = el.getBoundingClientRect(); u.uA.value = still ? 0 : Math.max(0, (b.top + b.height / 2 - innerHeight * 0.55) / innerHeight) * -1.1 // turns into place as it arrives
        renderer.render(scene, cam)
      })
      stop = () => { renderer.setAnimationLoop(null); ro.disconnect(); io.disconnect(); removeEventListener('pointermove', move); tex.dispose(); quad.geometry.dispose(); quad.material.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove() }
    })
    return () => { dead = true; stop() }
  }, [])
  return <div ref={host} className="iron" role="img" aria-label="A cast-iron manhole cover with the name PV Sairam Saketh" />
}
