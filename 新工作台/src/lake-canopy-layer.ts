import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl'
import type { FeatureCollection } from 'geojson'
import { dianchiBasinScene, loadBasinDemGrid, nearbyAsset } from './nearby'

export interface LakeCanopyController {
  layer: CustomLayerInterface
  setVisible: (visible: boolean) => void
  setExaggeration: (exaggeration: number) => void
  setDaylight: (daylight: boolean) => void
  dispose: () => void
}

type TreeInstance = {
  mx: number
  my: number
  relM: number
  scale: number
  yaw: number
  r: number
  g: number
  b: number
}

type PatchSource = {
  file: string
  bounds: readonly [number, number, number, number]
  stepM: number
}

// Build a clean multi-tiered 3D tree mesh (short trunk + 3 stacked faceted crown clusters).
function buildTreeGeometry() {
  const pos: number[] = []
  const nrm: number[] = []
  const shade: number[] = []
  const idx: number[] = []

  const addConeBand = (
    baseZ: number,
    topZ: number,
    baseR: number,
    topR: number,
    sides: number,
    offX: number,
    offY: number,
    aoBottom: number,
    aoTop: number,
    phase: number,
  ) => {
    const start = pos.length / 3
    for (let i = 0; i <= sides; i++) {
      const a = phase + (i / sides) * Math.PI * 2
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      pos.push(offX + ca * baseR, offY + sa * baseR, baseZ)
      const nx = ca * 0.85, ny = sa * 0.85, nz = 0.52
      nrm.push(nx, ny, nz)
      shade.push(aoBottom)
    }
    for (let i = 0; i <= sides; i++) {
      const a = phase + (i / sides) * Math.PI * 2
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      pos.push(offX + ca * topR, offY + sa * topR, topZ)
      const nx = ca * 0.65, ny = sa * 0.65, nz = 0.76
      nrm.push(nx, ny, nz)
      shade.push(aoTop)
    }
    const row = sides + 1
    for (let i = 0; i < sides; i++) {
      const b0 = start + i
      const b1 = start + i + 1
      const t0 = start + row + i
      const t1 = start + row + i + 1
      idx.push(b0, b1, t0, b1, t1, t0)
    }
  }

  // Short bark trunk (tint encodes negative flag via shade < 0 so shader paints warm bark brown)
  addConeBand(-0.08, 0.30, 0.12, 0.08, 5, 0, 0, -0.5, -0.35, 0.2)
  // Lower broad canopy skirt
  addConeBand(0.24, 0.62, 0.54, 0.34, 7, 0.04, -0.02, 0.45, 0.78, 0.0)
  // Mid crown
  addConeBand(0.50, 0.86, 0.44, 0.22, 7, -0.03, 0.04, 0.68, 0.96, 0.45)
  // Sunlit crown tip
  addConeBand(0.76, 1.05, 0.26, 0.02, 6, 0.01, -0.02, 0.88, 1.15, 0.9)

  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nrm),
    shades: new Float32Array(shade),
    indices: new Uint16Array(idx),
  }
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string) {
  const sh = gl.createShader(type)
  if (!sh) return null
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh)
    return null
  }
  return sh
}

function createProgram(gl: WebGL2RenderingContext) {
  const vsSrc = `#version 300 es
    precision highp float;
    uniform mat4 u_mvp;
    uniform float u_exaggeration;
    uniform float u_growth;
    uniform float u_mUnit;

    in vec3 a_pos;
    in vec3 a_nrm;
    in float a_shade;

    in vec4 i_locScale; // mx, my, relM, treeScaleM
    in vec4 i_colorYaw; // r, g, b, yaw

    out vec3 v_nrm;
    out float v_shade;
    out vec3 v_color;

    void main() {
      float mx = i_locScale.x;
      float my = i_locScale.y;
      float relM = i_locScale.z * u_exaggeration;
      float sc = i_locScale.w * u_growth;

      // Exact Web Mercator meters-per-unit at latitude corresponding to my (around 24.9 deg -> cos(lat) ~ 0.907)
      // Pre-scaled inside instance data so we multiply directly here cleanly:
      float yaw = i_colorYaw.w;
      float cy = cos(yaw), sy = sin(yaw);
      vec2 rotXY = vec2(a_pos.x * cy - a_pos.y * sy, a_pos.x * sy + a_pos.y * cy);
      vec3 rNrm = vec3(a_nrm.x * cy - a_nrm.y * sy, a_nrm.x * sy + a_nrm.y * cy, a_nrm.z);

      // Fuller volumetric canopy crown proportions
      float radM = sc * 0.85;
      float hM = sc * 1.28;
      vec3 world = vec3(
        mx + rotXY.x * radM * u_mUnit,
        my - rotXY.y * radM * u_mUnit,
        (relM - 0.35 + a_pos.z * hM) * u_mUnit
      );

      gl_Position = u_mvp * vec4(world, 1.0);
      v_nrm = normalize(rNrm);
      v_shade = a_shade;
      v_color = i_colorYaw.rgb;
    }
  `

  const fsSrc = `#version 300 es
    precision mediump float;
    uniform float u_daylight;

    in vec3 v_nrm;
    in float v_shade;
    in vec3 v_color;

    out vec4 outColor;

    void main() {
      vec3 sunDir = normalize(vec3(0.55, -0.35, 0.76));
      float ndl = max(dot(normalize(v_nrm), sunDir), 0.0);
      vec3 base;
      if (v_shade < 0.0) {
        // Shaded trunk bark
        base = vec3(0.24, 0.18, 0.13) * (0.65 + 0.35 * ndl);
      } else {
        vec3 leaf = mix(vec3(0.18, 0.36, 0.16), v_color, 0.72);
        vec3 sunlit = leaf * vec3(1.16, 1.18, 0.96);
        vec3 shadowTint = mix(vec3(0.08, 0.16, 0.12), vec3(0.14, 0.25, 0.18), u_daylight);
        float lightMix = clamp(0.26 + 0.74 * ndl, 0.0, 1.0) * clamp(v_shade, 0.35, 1.2);
        base = mix(shadowTint, sunlit, clamp(lightMix, 0.0, 1.0));
      }
      if (u_daylight < 0.5) {
        base *= vec3(0.68, 0.76, 0.80);
      }
      outColor = vec4(base, 1.0);
    }
  `

  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  if (!vs || !fs) return null
  const prog = gl.createProgram()
  if (!prog) return null
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog)
    return null
  }
  return prog
}

function hash2d(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123
  return s - Math.floor(s)
}

function sampleDem(
  grid: { width: number; height: number; rel: Float32Array },
  bounds: readonly [number, number, number, number],
  lon: number,
  lat: number,
) {
  const [bw, bs, be, bn] = bounds
  if (lon < bw || lon > be || lat < bs || lat > bn) return -999
  const fx = ((lon - bw) / (be - bw)) * (grid.width - 1)
  const fy = ((bn - lat) / (bn - bs)) * (grid.height - 1)
  const x0 = Math.max(0, Math.min(grid.width - 2, Math.floor(fx)))
  const y0 = Math.max(0, Math.min(grid.height - 2, Math.floor(fy)))
  const dx = fx - x0
  const dy = fy - y0
  const i00 = y0 * grid.width + x0
  const v00 = grid.rel[i00]
  const v10 = grid.rel[i00 + 1]
  const v01 = grid.rel[i00 + grid.width]
  const v11 = grid.rel[i00 + grid.width + 1]
  return v00 * (1 - dx) * (1 - dy) + v10 * dx * (1 - dy) + v01 * (1 - dx) * dy + v11 * dx * dy
}

function buildBuildingExcluder(buildings?: FeatureCollection | null) {
  const buckets = new globalThis.Map<string, [number, number, number, number][]>()
  const cellDeg = 0.002
  if (buildings?.features) {
    for (const feat of buildings.features) {
      if (feat.geometry.type !== 'Polygon') continue
      const ring = feat.geometry.coordinates[0]
      if (!ring?.length) continue
      let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity
      for (const pt of ring) {
        if (pt[0] < minLon) minLon = pt[0]
        if (pt[1] < minLat) minLat = pt[1]
        if (pt[0] > maxLon) maxLon = pt[0]
        if (pt[1] > maxLat) maxLat = pt[1]
      }
      const box: [number, number, number, number] = [minLon - 0.00008, minLat - 0.00008, maxLon + 0.00008, maxLat + 0.00008]
      const gx0 = Math.floor(box[0] / cellDeg), gx1 = Math.floor(box[2] / cellDeg)
      const gy0 = Math.floor(box[1] / cellDeg), gy1 = Math.floor(box[3] / cellDeg)
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gy = gy0; gy <= gy1; gy++) {
          const key = `${gx},${gy}`
          const list = buckets.get(key)
          if (list) list.push(box)
          else buckets.set(key, [box])
        }
      }
    }
  }
  return (lon: number, lat: number) => {
    const key = `${Math.floor(lon / cellDeg)},${Math.floor(lat / cellDeg)}`
    const list = buckets.get(key)
    if (!list) return false
    for (const [w, s, e, n] of list) {
      if (lon >= w && lon <= e && lat >= s && lat <= n) return true
    }
    return false
  }
}

async function generateInstances(buildings: FeatureCollection | null | undefined, signal: AbortSignal): Promise<TreeInstance[]> {
  const demAsset = dianchiBasinScene.elevation
  const grid = await loadBasinDemGrid(demAsset, signal)
  signal.throwIfAborted()

  const closeups = (dianchiBasinScene as { closeups?: { file: string; bounds: number[] }[] }).closeups ?? []
  const sources: PatchSource[] = [
    ...closeups.map((c) => ({
      file: c.file,
      bounds: c.bounds as [number, number, number, number],
      stepM: c.file.includes('xishan') ? 12 : 16,
    })),
    {
      file: dianchiBasinScene.imagery.file,
      bounds: dianchiBasinScene.imagery.bounds as [number, number, number, number],
      stepM: 44,
    },
  ]

  const isInsideBuilding = buildBuildingExcluder(buildings)
  const coveredCloseups = closeups.map((c) => c.bounds as [number, number, number, number])
  const inCloseup = (lon: number, lat: number) =>
    coveredCloseups.some(([w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n)

  const trees: TreeInstance[] = []
  const maxTrees = 26000

  for (let sIdx = 0; sIdx < sources.length; sIdx++) {
    if (trees.length >= maxTrees) break
    signal.throwIfAborted()
    const src = sources[sIdx]
    const resp = await fetch(nearbyAsset(src.file), { signal })
    if (!resp.ok) continue
    const blob = await resp.blob()
    const bmp = await createImageBitmap(blob)
    try {
      const w = Math.min(bmp.width, 768)
      const h = Math.min(bmp.height, 768)
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')
      if (!ctx) continue
      ctx.drawImage(bmp, 0, 0, w, h)
      const px = ctx.getImageData(0, 0, w, h).data
      const [bw, bs, be, bn] = src.bounds
      const lonMeters = (be - bw) * 101100
      const latMeters = (bn - bs) * 111000
      const nx = Math.max(12, Math.round(lonMeters / src.stepM))
      const ny = Math.max(12, Math.round(latMeters / src.stepM))
      const isBasinFallback = sIdx === sources.length - 1

      for (let iy = 0; iy < ny; iy++) {
        if (trees.length >= maxTrees) break
        for (let ix = 0; ix < nx; ix++) {
          if (trees.length >= maxTrees) break
          const jx = (hash2d(ix + sIdx * 313, iy * 1.7) - 0.5) * 0.72
          const jy = (hash2d(ix * 1.3, iy + sIdx * 547) - 0.5) * 0.72
          const u = Math.max(0.01, Math.min(0.99, (ix + 0.5 + jx) / nx))
          const v = Math.max(0.01, Math.min(0.99, (iy + 0.5 + jy) / ny))
          const lon = bw + u * (be - bw)
          const lat = bn - v * (bn - bs)
          if (isBasinFallback && inCloseup(lon, lat)) continue

          const pxX = Math.min(w - 1, Math.max(0, Math.floor(u * w)))
          const pxY = Math.min(h - 1, Math.max(0, Math.floor(v * h)))
          const o = (pxY * w + pxX) * 4
          const r = px[o], g = px[o + 1], b = px[o + 2]

          const relM = sampleDem(grid, demAsset.bounds as [number, number, number, number], lon, lat)
          if (relM <= 0.85 || relM > 950) continue

          // Excess green detector (also detects shaded western pine slopes at >35m elevation while skipping roads and bare rock)
          const exg = 2 * g - r - b
          const ridgeSlope = relM > 35 && exg >= 7 && g >= 24 && g >= r * 0.96 && g >= b * 1.02
          const lushPark = exg >= 14 && g >= 38 && g >= r * 1.02 && g >= b * 1.06
          if (!ridgeSlope && !lushPark) continue
          if (isInsideBuilding(lon, lat)) continue

          const mc = MercatorCoordinate.fromLngLat([lon, lat], 0)
          const slopeBoost = relM > 35 ? 1.2 : 1.0
          const sizeRand = hash2d(ix * 7.1, iy * 3.9 + sIdx)
          const scale = (7.5 + sizeRand * 9.5) * slopeBoost
          const warmShift = (hash2d(ix * 2.3, iy * 9.1) - 0.5) * 0.08
          trees.push({
            mx: mc.x,
            my: mc.y,
            relM,
            scale,
            yaw: hash2d(ix * 5.3, iy * 11.7) * Math.PI * 2,
            r: Math.min(1, Math.max(0.08, (r / 255) * 1.15 + warmShift)),
            g: Math.min(1, Math.max(0.18, (g / 255) * 1.22)),
            b: Math.min(1, Math.max(0.06, (b / 255) * 1.05)),
          })
        }
      }
    } finally {
      bmp.close()
    }
  }
  return trees
}

export function createLakeCanopyLayer(options: {
  buildings?: FeatureCollection | null
  exaggeration: number
  daylight: boolean
}): LakeCanopyController {
  let visible = true
  let exaggeration = options.exaggeration
  let daylight = options.daylight
  let mapRef: MapLibreMap | null = null
  let disposed = false
  let controller: AbortController | null = null

  let program: WebGLProgram | null = null
  let vao: WebGLVertexArrayObject | null = null
  let vboPos: WebGLBuffer | null = null
  let vboNrm: WebGLBuffer | null = null
  let vboShade: WebGLBuffer | null = null
  let ibo: WebGLBuffer | null = null
  let vboInstLoc: WebGLBuffer | null = null
  let vboInstCol: WebGLBuffer | null = null
  let indexCount = 0
  let instanceCount = 0
  let pendingInstances: TreeInstance[] | null = null

  const uploadInstances = (gl: WebGL2RenderingContext, list: TreeInstance[]) => {
    if (!vao || disposed) return
    instanceCount = list.length
    const locData = new Float32Array(instanceCount * 4)
    const colData = new Float32Array(instanceCount * 4)
    for (let i = 0; i < instanceCount; i++) {
      const t = list[i]
      const o = i * 4
      locData[o] = t.mx
      locData[o + 1] = t.my
      locData[o + 2] = t.relM
      locData[o + 3] = t.scale
      colData[o] = t.r
      colData[o + 1] = t.g
      colData[o + 2] = t.b
      colData[o + 3] = t.yaw
    }
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, vboInstLoc)
    gl.bufferData(gl.ARRAY_BUFFER, locData, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, vboInstCol)
    gl.bufferData(gl.ARRAY_BUFFER, colData, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
  }

  const layer: CustomLayerInterface = {
    id: 'lake-canopy',
    type: 'custom',
    renderingMode: '3d',
    onAdd(map, gl) {
      mapRef = map
      if (!(gl instanceof WebGL2RenderingContext)) return
      program = createProgram(gl)
      if (!program) return

      const geom = buildTreeGeometry()
      indexCount = geom.indices.length
      vao = gl.createVertexArray()
      vboPos = gl.createBuffer()
      vboNrm = gl.createBuffer()
      vboShade = gl.createBuffer()
      ibo = gl.createBuffer()
      vboInstLoc = gl.createBuffer()
      vboInstCol = gl.createBuffer()
      if (!vao || !vboPos || !vboNrm || !vboShade || !ibo || !vboInstLoc || !vboInstCol) return

      gl.bindVertexArray(vao)

      const locPos = gl.getAttribLocation(program, 'a_pos')
      gl.bindBuffer(gl.ARRAY_BUFFER, vboPos)
      gl.bufferData(gl.ARRAY_BUFFER, geom.positions, gl.STATIC_DRAW)
      if (locPos >= 0) {
        gl.enableVertexAttribArray(locPos)
        gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, 0, 0)
      }

      const locNrm = gl.getAttribLocation(program, 'a_nrm')
      gl.bindBuffer(gl.ARRAY_BUFFER, vboNrm)
      gl.bufferData(gl.ARRAY_BUFFER, geom.normals, gl.STATIC_DRAW)
      if (locNrm >= 0) {
        gl.enableVertexAttribArray(locNrm)
        gl.vertexAttribPointer(locNrm, 3, gl.FLOAT, false, 0, 0)
      }

      const locShade = gl.getAttribLocation(program, 'a_shade')
      gl.bindBuffer(gl.ARRAY_BUFFER, vboShade)
      gl.bufferData(gl.ARRAY_BUFFER, geom.shades, gl.STATIC_DRAW)
      if (locShade >= 0) {
        gl.enableVertexAttribArray(locShade)
        gl.vertexAttribPointer(locShade, 1, gl.FLOAT, false, 0, 0)
      }

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW)

      const locInst = gl.getAttribLocation(program, 'i_locScale')
      gl.bindBuffer(gl.ARRAY_BUFFER, vboInstLoc)
      if (locInst >= 0) {
        gl.enableVertexAttribArray(locInst)
        gl.vertexAttribPointer(locInst, 4, gl.FLOAT, false, 0, 0)
        gl.vertexAttribDivisor(locInst, 1)
      }

      const locCol = gl.getAttribLocation(program, 'i_colorYaw')
      gl.bindBuffer(gl.ARRAY_BUFFER, vboInstCol)
      if (locCol >= 0) {
        gl.enableVertexAttribArray(locCol)
        gl.vertexAttribPointer(locCol, 4, gl.FLOAT, false, 0, 0)
        gl.vertexAttribDivisor(locCol, 1)
      }

      gl.bindVertexArray(null)

      if (pendingInstances) {
        uploadInstances(gl, pendingInstances)
        pendingInstances = null
        return
      }

      controller = new AbortController()
      generateInstances(options.buildings, controller.signal)
        .then((list) => {
          if (disposed) return
          pendingInstances = list
          mapRef?.triggerRepaint()
        })
        .catch(() => {})
    },

    render(gl, rawInput) {
      if (!visible || disposed || !(gl instanceof WebGL2RenderingContext) || !program || !vao) return
      if (pendingInstances) {
        uploadInstances(gl, pendingInstances)
        pendingInstances = null
      }
      if (!instanceCount) return
      const zoom = mapRef?.getZoom() ?? 11
      if (zoom < 12.6) return
      const growth = Math.max(0, Math.min(1, (zoom - 12.6) / 1.4))

      const input = rawInput as CustomRenderMethodInput | number[]
      const matrix = Array.isArray(input)
        ? input
        : (input.defaultProjectionData?.mainMatrix ?? input.modelViewProjectionMatrix)
      if (!matrix) return

      const prevProg = gl.getParameter(gl.CURRENT_PROGRAM)
      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING)
      const prevDepth = gl.isEnabled(gl.DEPTH_TEST)
      const prevCull = gl.isEnabled(gl.CULL_FACE)
      const prevBlend = gl.isEnabled(gl.BLEND)

      gl.useProgram(program)
      gl.bindVertexArray(vao)
      gl.enable(gl.DEPTH_TEST)
      gl.disable(gl.CULL_FACE)
      gl.disable(gl.BLEND)

      const mUnit = MercatorCoordinate.fromLngLat([102.66, 24.92], 0).meterInMercatorCoordinateUnits()
      gl.uniformMatrix4fv(gl.getUniformLocation(program, 'u_mvp'), false, matrix as Float32List)
      gl.uniform1f(gl.getUniformLocation(program, 'u_exaggeration'), exaggeration)
      gl.uniform1f(gl.getUniformLocation(program, 'u_growth'), growth)
      gl.uniform1f(gl.getUniformLocation(program, 'u_mUnit'), mUnit)
      gl.uniform1f(gl.getUniformLocation(program, 'u_daylight'), daylight ? 1.0 : 0.0)

      gl.drawElementsInstanced(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0, instanceCount)

      gl.bindVertexArray(prevVao)
      gl.useProgram(prevProg)
      if (!prevDepth) gl.disable(gl.DEPTH_TEST)
      if (!prevCull) gl.disable(gl.CULL_FACE)
      if (prevBlend) gl.enable(gl.BLEND)
    },

    onRemove(_map, gl) {
      disposed = true
      controller?.abort()
      if (gl instanceof WebGL2RenderingContext) {
        if (program) gl.deleteProgram(program)
        if (vao) gl.deleteVertexArray(vao)
        for (const buf of [vboPos, vboNrm, vboShade, ibo, vboInstLoc, vboInstCol]) {
          if (buf) gl.deleteBuffer(buf)
        }
      }
      program = null
      vao = null
      mapRef = null
    },
  }

  return {
    layer,
    setVisible(v) {
      visible = v
      mapRef?.triggerRepaint()
    },
    setExaggeration(e) {
      exaggeration = e
      mapRef?.triggerRepaint()
    },
    setDaylight(d) {
      daylight = d
      mapRef?.triggerRepaint()
    },
    dispose() {
      disposed = true
      controller?.abort()
      pendingInstances = null
      mapRef = null
    },
  }
}
