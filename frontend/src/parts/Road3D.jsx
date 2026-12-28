import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { fileUrl } from '../api.js'
import { PAINT, ringPath } from '../paint.js'
import { offsetAt } from './RoadStrip.jsx'

const TILE = 2048, ACROSS = 480, ROAD = 7, K = ROAD / ACROSS // K: scene units per strip pixel
const noise = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s) }
const smooth = (x, y) => {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v)
  return (noise(i, j) * (1 - a) + noise(i + 1, j) * a) * (1 - b) + (noise(i, j + 1) * (1 - a) + noise(i + 1, j + 1) * a) * b
}

// The road rebuilt from its own photograph: the unrolled footage is the surface, and each pothole is pressed into it.
export default function Road3D({ survey, detections: d, videoRef, focus, onPick }) {
  const host = useRef(), pick = useRef(onPick), hot = useRef(focus)
  pick.current = onPick
  hot.current = focus

  useEffect(() => {
    const el = host.current
    let renderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) } catch { el.dataset.failed = 'yes'; return }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(52, 1, 0.05, 160)
    const haze = new THREE.Color('#b9c3c5')
    scene.fog = new THREE.Fog(haze, 16, 78)
    const sky = new THREE.Mesh(new THREE.SphereGeometry(120, 24, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { haze: { value: haze } },
      vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: `varying vec3 p; uniform vec3 haze;
        float h(vec2 v){ return fract(sin(dot(v,vec2(127.1,311.7)))*43758.5453); }
        float n(vec2 v){ vec2 i=floor(v), f=fract(v); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){ vec3 d=normalize(p); float up=max(d.y,0.); vec2 c=d.xz/(up+.18)*1.6;
          float cloud=n(c)*.5+n(c*2.1)*.3+n(c*4.3)*.2; vec3 col=mix(haze,mix(vec3(.30,.36,.41),vec3(.80,.84,.86),cloud),smoothstep(0.02,.3,up));
          gl_FragColor=vec4(col,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }))
    scene.add(sky)
    const pmrem = new THREE.PMREMGenerator(renderer), skyScene = new THREE.Scene()
    skyScene.add(sky.clone())
    const env = pmrem.fromScene(skyScene, 0.02).texture
    scene.environment = env
    scene.environmentIntensity = 0.75
    const sun = new THREE.DirectionalLight('#fff3e0', 1.9)
    sun.position.set(-5, 4, -3)
    scene.add(sun, new THREE.HemisphereLight('#dfe7ea', '#54503f', 0.5))

    // --- Verges: soil, then grass that thickens away from the road ---
    const soilCanvas = document.createElement('canvas'); soilCanvas.width = soilCanvas.height = 256
    const sg = soilCanvas.getContext('2d'), px = sg.createImageData(256, 256)
    for (let i = 0; i < 65536; i++) {
      const x = i % 256, y = i >> 8, a = smooth(x / 22, y / 22), b = noise(x, y)
      px.data.set([52 + a * 34 + b * 20, 66 + a * 36 + b * 20, 28 + a * 16 + b * 10, 255], i * 4)
    }
    sg.putImageData(px, 0, 0)
    const soil = new THREE.CanvasTexture(soilCanvas)
    soil.wrapS = soil.wrapT = THREE.RepeatWrapping; soil.repeat.set(7, 60); soil.colorSpace = THREE.SRGBColorSpace
    const verge = new THREE.MeshStandardMaterial({ map: soil, roughness: 1 })
    const verges = new THREE.Group()
    for (const side of [-1, 1]) {
      const g = new THREE.PlaneGeometry(26, 200, 26, 100).rotateX(-Math.PI / 2), p = g.attributes.position
      for (let i = 0; i < p.count; i++) {
        const out = (p.getX(i) * side + 13) // 0 at the road edge
        p.setY(i, out < 0.6 ? -0.03 : (smooth(p.getX(i) * 0.6, p.getZ(i) * 0.6) - 0.3) * Math.min(out * 0.09, 0.7))
      }
      g.computeVertexNormals()
      const m = new THREE.Mesh(g, verge)
      m.position.x = side * (ROAD / 2 + 12.9)
      verges.add(m)
    }
    scene.add(verges)
    const blade = new THREE.BufferGeometry()
    blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.011, 0, 0, 0.011, 0, 0, 0.035, 0.24, 0.03], 3))
    blade.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3))
    const BLADES = 42000, SPAN = 44
    const grass = new THREE.InstancedMesh(blade, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), BLADES)
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), tint = new THREE.Color()
    for (let i = 0; i < BLADES; i++) {
      const side = i % 2 ? 1 : -1, out = 0.12 + Math.random() ** 1.8 * 9
      e.set((Math.random() - 0.5) * 0.7, Math.random() * 6.28, (Math.random() - 0.5) * 0.7)
      m4.compose(new THREE.Vector3(side * (ROAD / 2 + out), Math.min(out * 0.02, 0.1) - 0.03, (Math.random() - 0.5) * SPAN), q.setFromEuler(e),
        new THREE.Vector3(1, 0.35 + Math.random() * 0.75 * Math.min(1, out), 1))
      grass.setMatrixAt(i, m4)
      grass.setColorAt(i, tint.setHSL(0.19 + Math.random() * 0.07, 0.34 + Math.random() * 0.2, 0.1 + Math.random() * 0.13))
    }
    grass.frustumCulled = false
    scene.add(grass)

    // --- A hazy line of trees beyond the fields ---
    const treeCanvas = document.createElement('canvas'); treeCanvas.width = 2048; treeCanvas.height = 160
    const tg = treeCanvas.getContext('2d')
    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * 2048, tall = 18 + smooth(x / 70, 3) * 70 + smooth(x / 17, 9) * 34, up = Math.random(), y = 160 - up * tall, r = 1.5 + Math.random() * 4.5, shade = 0.75 + up * 0.35 + Math.random() * 0.25
      tg.fillStyle = `rgb(${84 * shade} ${97 * shade} ${84 * shade})`
      for (const ox of [-2048, 0, 2048]) { tg.beginPath(); tg.arc(x + ox, y, r, 0, 7); tg.fill() }
    }
    const treeTex = new THREE.CanvasTexture(treeCanvas); treeTex.colorSpace = THREE.SRGBColorSpace; treeTex.wrapS = THREE.RepeatWrapping; treeTex.repeat.x = 2
    const trees = new THREE.Mesh(new THREE.CylinderGeometry(54, 54, 7, 48, 1, true), new THREE.MeshBasicMaterial({ map: treeTex, transparent: true, side: THREE.BackSide, alphaTest: 0.3 }))
    trees.position.y = 3
    scene.add(trees)

    // --- Road, one mesh per photo tile, built only near the camera ---
    const holes = d.marks.map(([n, x, y, w, h]) => ({ n, x: x + w / 2, y: y + h / 2, rx: w * 0.5, ry: h * 0.5, depth: Math.min(0.1 + Math.sqrt(w * h) * K * 0.17, 0.5) }))
    const tiles = new Map(), loader = new THREE.ImageLoader()
    const waterMat = new THREE.MeshPhysicalMaterial({ color: '#6d7878', roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.86, envMapIntensity: 1.6 })
    const build = (i) => {
      const group = new THREE.Group()
      tiles.set(i, group)
      scene.add(group)
      loader.load(fileUrl(survey.id, `strip/${i}.webp`), (img) => {
        if (tiles.get(i) !== group) return
        const near = holes.filter((h) => h.x + h.rx * 1.4 > i * TILE && h.x - h.rx * 1.4 < i * TILE + img.width)
        const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
        const g = cv.getContext('2d', { willReadFrequently: true })
        g.drawImage(img, 0, 0)
        const wet = new Set(near.filter((h) => {
          const x = h.x - i * TILE
          if (x < 4 || x > img.width - 4) return false
          let bright = 0
          const s = g.getImageData(x - 3, Math.min(Math.max(h.y - 3, 0), img.height - 6), 6, 6).data
          for (let k = 0; k < s.length; k += 4) if (s[k] > 125 && Math.max(s[k], s[k + 2]) - Math.min(s[k], s[k + 2]) < 26) bright++
          return bright > 18
        }).map((h) => h.n))
        for (const h of near) { // sprayed onto the surface, so it follows every dip
          const p = new Path2D(ringPath(h.n, h.x - h.rx * 1.12 - i * TILE, h.y - h.ry * 1.12, h.rx * 2.24, h.ry * 2.24))
          g.strokeStyle = PAINT[d.severity[h.n]]
          for (const [w, a] of [[15, 0.16], [8, 0.4], [4.5, 0.85]]) { g.lineWidth = w; g.globalAlpha = a; g.stroke(p) }
        }
        const map = new THREE.CanvasTexture(cv)
        map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = renderer.capabilities.getMaxAnisotropy()
        const nx = Math.round(img.width / 5), ny = 96, pos = new Float32Array((nx + 1) * (ny + 1) * 3), uv = new Float32Array((nx + 1) * (ny + 1) * 2), idx = []
        for (let a = 0, v = 0; a <= nx; a++) for (let b = 0; b <= ny; b++, v++) {
          const sx = i * TILE + (a / nx) * img.width, sy = (b / ny) * ACROSS
          let y = (smooth(sx / 60, sy / 60) - 0.5) * 0.05 + (noise(sx, sy) - 0.5) * 0.012
          for (const h of near) {
            const dx = (sx - h.x) / h.rx, dy = (sy - h.y) / h.ry, r = Math.hypot(dx, dy) * (0.88 + smooth(sx / 14 + h.n, sy / 14) * 0.26)
            if (r < 1) y -= h.depth * Math.pow(1 - r * r, 0.65)
            else if (r < 1.25) y += 0.02 * (1.25 - r) * 4
          }
          pos.set([(sy / ACROSS - 0.5) * ROAD, y, -sx * K], v * 3)
          uv.set([a / nx, 1 - b / ny], v * 2)
          if (a < nx && b < ny) { const w = v + ny + 1; idx.push(v, v + 1, w, w, v + 1, w + 1) }
        }
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
        geo.setIndex(idx); geo.computeVertexNormals()
        group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 1.4, roughness: 0.92 })))
        for (const h of near) if (wet.has(h.n) && h.x >= i * TILE) {
          const w = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), waterMat)
          w.scale.set(h.ry * K, 1, h.rx * K)
          w.position.set((h.y / ACROSS - 0.5) * ROAD, -h.depth * 0.38, -h.x * K)
          group.add(w)
        }
      })
    }
    const drop = (i) => {
      const g = tiles.get(i)
      tiles.delete(i); scene.remove(g)
      g.traverse((o) => { o.geometry?.dispose(); if (o.material?.map) { o.material.map.dispose(); o.material.dispose() } })
    }

    // --- Survey pin flags, one per pothole ---
    const pole = new THREE.CylinderGeometry(0.012, 0.012, 0.95, 6).translate(0, 0.475, 0), poleMat = new THREE.MeshStandardMaterial({ color: '#d5d9da', roughness: 0.5, metalness: 0.6 })
    const cloth = new THREE.PlaneGeometry(0.42, 0.28, 8, 1).translate(0.21, 0.81, 0), textures = []
    const flags = holes.map((h) => {
      const cv = document.createElement('canvas'); cv.width = 96; cv.height = 64
      const g = cv.getContext('2d'), sev = d.severity[h.n]
      g.fillStyle = PAINT[sev]; g.fillRect(0, 0, 96, 64)
      g.fillStyle = sev === 'high' ? '#fff' : '#1f2324'; g.font = '800 40px "Overpass Variable", sans-serif'; g.textAlign = 'center'; g.fillText(h.n, 48, 47)
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; textures.push(t)
      const flag = new THREE.Group(), c = new THREE.Mesh(cloth, new THREE.MeshStandardMaterial({ map: t, side: THREE.DoubleSide, roughness: 0.8 }))
      c.userData.n = h.n
      flag.add(new THREE.Mesh(pole, poleMat), c)
      const side = h.y > ACROSS / 2 ? 1 : -1
      flag.position.set(Math.max(-ROAD / 2, Math.min(ROAD / 2, ((h.y + side * (h.ry + 14)) / ACROSS - 0.5) * ROAD)), 0, -h.x * K)
      flag.userData.n = h.n
      scene.add(flag)
      return flag
    })

    // --- Looking around ---
    let yaw = 0, pitch = 0.3, dist = 4.2, drag = null, moved = 0
    const cv = renderer.domElement, ray = new THREE.Raycaster()
    const down = (ev) => { drag = [ev.clientX, ev.clientY]; moved = 0; cv.setPointerCapture(ev.pointerId) }
    const move = (ev) => {
      if (!drag) return
      const dx = ev.clientX - drag[0], dy = ev.clientY - drag[1]
      moved += Math.abs(dx) + Math.abs(dy)
      yaw -= dx * 0.005; pitch = Math.max(0.1, Math.min(1.35, pitch + dy * 0.004)); drag = [ev.clientX, ev.clientY]
    }
    const up = (ev) => {
      if (drag && moved < 6) {
        const b = cv.getBoundingClientRect()
        ray.setFromCamera(new THREE.Vector2(((ev.clientX - b.left) / b.width) * 2 - 1, 1 - ((ev.clientY - b.top) / b.height) * 2), camera)
        const hit = ray.intersectObjects(flags, true)[0]
        if (hit?.object.userData.n) pick.current(hit.object.userData.n)
      }
      drag = null
    }
    const wheel = (ev) => { ev.preventDefault(); dist = Math.max(1.6, Math.min(12, dist * (1 + ev.deltaY * 0.001))) }
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up)
    cv.addEventListener('wheel', wheel, { passive: false })
    const size = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight, false)
      camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1); camera.updateProjectionMatrix()
    })
    size.observe(el)

    let at = offsetAt(d, videoRef.current?.currentTime || 0), seen = true
    const io = new IntersectionObserver(([x]) => { seen = x.isIntersecting })
    io.observe(el)
    renderer.setAnimationLoop((now) => {
      if (!seen) return
      const goal = offsetAt(d, videoRef.current?.currentTime || 0)
      at = Math.abs(goal - at) > TILE ? goal : at + (goal - at) * 0.18
      const z = -at * K, here = Math.floor(at / TILE)
      for (let i = here - 1; i <= here + 2; i++) if (i >= 0 && i < survey.strip_tiles && !tiles.has(i)) build(i)
      for (const i of tiles.keys()) if (i < here - 2 || i > here + 3) drop(i)
      verges.position.z = Math.round(z / 10) * 10 // steps by whole texture repeats, so it never visibly jumps
      grass.position.z = Math.round(z / (SPAN / 4)) * (SPAN / 4)
      sky.position.set(0, 0, z); trees.position.z = z; treeTex.offset.x = -z * 0.002
      camera.position.set(Math.sin(yaw) * Math.cos(pitch) * dist, 0.35 + Math.sin(pitch) * dist, z + Math.cos(yaw) * Math.cos(pitch) * dist)
      camera.lookAt(0, 0.05, z - 1.2)
      for (const f of flags) {
        f.visible = Math.abs(f.position.z - z) < 46
        if (!f.visible) continue
        f.children[1].rotation.y = Math.sin(now / 420 + f.userData.n) * 0.22 + yaw * 0.6
        f.scale.setScalar(hot.current === f.userData.n ? 1.5 : 1)
      }
      renderer.render(scene, camera)
    })

    return () => {
      renderer.setAnimationLoop(null); size.disconnect(); io.disconnect()
      ;[...tiles.keys()].forEach(drop)
      scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.() })
      textures.forEach((t) => t.dispose()); soil.dispose(); treeTex.dispose(); env.dispose(); pmrem.dispose()
      renderer.dispose(); renderer.forceContextLoss(); cv.remove()
    }
  }, [survey.id, survey.strip_tiles, d, videoRef])

  return (
    <div className="road3d">
      <div ref={host} className="gl" />
      <p className="hint">Drag to look around, scroll to zoom, press play to travel. Depth is illustrative, not measured.</p>
    </div>
  )
}
