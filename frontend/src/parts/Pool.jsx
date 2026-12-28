import { useEffect, useRef } from 'react'

// The guide's face: a hole in the tarmac, full of water that moves with both voices.
const FRAG = `precision highp float;
uniform vec2 R; uniform float T, M, V, K, L;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= .5; } return s; }
float edge(vec2 p){ vec2 d = normalize(p * vec2(.66, 1.) + 1e-4);
  float r = length(p * vec2(.60, 1.));
  return r - .60 - smoothstep(.0, .55, r) * (.34 * (noise(d * 1.25 + 4.7) - .5) + .08 * (noise(d * 3.4 + 1.3) - .5) + .05 * (noise(d * 11.) - .5)); }
float ring(vec2 p, vec2 o, float k, float s){ float r = length((p - o) * vec2(.8, 1.15)); return sin(r * k - T * s) * exp(-r * 2.1); }
float wave(vec2 p){ float h = .26 * noise(p * 2.2 + T * .2) + .10 * noise(p * 5.5 - T * .3);
  h += V * (.16 * ring(p, vec2(-.42, .10), 24., 10.) + .15 * ring(p, vec2(.40, -.12), 27., 11.) + .10 * ring(p, vec2(.08, .26), 31., 12.));
  float r = length(p * vec2(.60, 1.)); h += M * .11 * sin(r * 40. + T * 9.) * smoothstep(.05, .5, r);
  h += K * .15 * sin(p.x * 7. + p.y * 3. + 3. * noise(p * 1.8 + T * .4) - T * 4.);
  return h; }
vec3 sky(vec2 q){ vec3 c = mix(vec3(.93, .72, .62), vec3(.30, .42, .54), smoothstep(-.7, .35, q.y));
  return mix(c, vec3(.98, .93, .90), .8 * smoothstep(.46, .72, fbm(q * vec2(1.3, 2.4) + vec2(T * .03, 2.)))); }
void main(){
  vec2 p = (gl_FragCoord.xy * 2. - R) / min(R.x, R.y); float fit = max(1., 1.38 * R.y / R.x); p *= fit; p.y -= .10 * step(fit, 1.2);
  float px = 2. * fit / min(R.x, R.y), d = edge(p), g = noise(p * 46.) * .5 + noise(p * 90. + 4.) * .5;
  vec3 c = vec3(.150, .160, .170) * (.60 + .8 * g) + step(.84, noise(p * 60. + 20.)) * .06;
  c *= 1. - .5 * smoothstep(.09, 0., d);
  float a = atan(p.y, p.x * .6), near = smoothstep(.46, .0, d);
  for (int i = 0; i < 5; i++) { float f = float(i), at = -2.7 + f * 1.24 + .5 * hash(vec2(f, 3.)), off = a - at - .5 * (noise(p * 4.5 + f * 9.) - .5) - .16 * (noise(p * 15. + f) - .5);
    c *= 1. - .85 * smoothstep(.026 * near + .004, .004, abs(off)) * near * step(0., d); }
  float swell = max(M, V), arc = mix(smoothstep(.36, .52, noise(vec2(a * 1.1 + 5., 2.))), 1., L), w = .034 + .03 * swell, dust = noise(p * 70.), far = d - .15 - .035 * (noise(p * 2.2 + 8.) - .5);
  float paint = smoothstep(w + .022, w - .012, abs(far)) * (.66 + .45 * dust) + .34 * smoothstep(w * 3.6, 0., abs(far)) * step(.40, dust);
  c = mix(c, vec3(1., .23, .55) * (1. + .35 * swell), clamp(paint * arc, 0., 1.));
  if (d < 0.) {
    float deep = clamp(-d / .15, 0., 1.), stone = noise(p * 22.) * .6 + noise(p * 48.) * .5, lit = .45 + .75 * smoothstep(.5, -.5, p.y + .3 * p.x);
    c = mix(vec3(.60, .46, .33), vec3(.17, .115, .08), deep) * (.35 + 1.05 * stone) * lit;
    vec2 e = vec2(.012, 0.); float h = wave(p); vec2 n = vec2(wave(p + e) - h, wave(p + e.yx) - h) / e.x;
    vec3 s = sky(p + n * .16) * .86;
    s += vec3(1., .95, .9) * pow(clamp(dot(normalize(vec3(-n * .5, 1.)), normalize(vec3(-.35, .6, .75))), 0., 1.), 36.) * .4;
    s *= .55 + .45 * smoothstep(-.13, -.34, d);
    c = mix(c, s, smoothstep(-.125, -.125 - px * 2.5, d + .03 * (noise(p * 9.) - .5)));
  }
  gl_FragColor = vec4(c, 1.);
}`

// level() returns { mic, voice, think, live }, each 0 to 1.
export default function Pool({ level, slow }) {
  const ref = useRef(), get = useRef(level)
  get.current = level
  useEffect(() => {
    const c = ref.current, gl = c.getContext('webgl', { antialias: false, powerPreference: 'low-power' })
    if (!gl) return // the stylesheet has a still pool behind it
    const prog = gl.createProgram()
    for (const [type, src] of [[gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }'], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s)
    }
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { c.hidden = true; return }
    gl.useProgram(prog)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0)
    const at = Object.fromEntries(['R', 'T', 'M', 'V', 'K', 'L'].map((k) => [k, gl.getUniformLocation(prog, k)])), now = { mic: 0, voice: 0, think: 0, live: 0 }
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches, every = still ? 250 : slow ? 45 : 0
    let raf, last = -1e9
    const draw = (t) => {
      raf = requestAnimationFrame(draw)
      if (t - last < every) return
      last = t
      const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr), want = get.current()
      if (!W) return
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; gl.viewport(0, 0, W, H) }
      for (const k in now) now[k] += ((want[k] || 0) - now[k]) * (want[k] > now[k] ? 0.35 : 0.09)
      gl.uniform2f(at.R, W, H); gl.uniform1f(at.T, still ? 3 : t / 1000)
      gl.uniform1f(at.M, now.mic); gl.uniform1f(at.V, now.voice); gl.uniform1f(at.K, still ? 0 : now.think); gl.uniform1f(at.L, now.live)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [slow])
  return <canvas ref={ref} className="pool" aria-hidden="true" />
}
