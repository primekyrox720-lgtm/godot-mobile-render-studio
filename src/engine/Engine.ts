// Imperative WebGL2 renderer (three.js). React only mounts the canvas and forwards state.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { Sky } from "three/addons/objects/Sky.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { FXAAPass } from "three/addons/postprocessing/FXAAPass.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { makeAsphalt, makeConcrete, makeFacade, makePuddleMask, makeRoadMarkings } from "./textures";
import { pixelRatioFor, type SceneObject, type SceneState } from "./types";
import { AdaptiveResolution, frameDue, renderingPolicy } from "./performance";

export interface MemoryReport {
  texturesMB: number;
  geometryMB: number;
  targetsMB: number;
  totalMB: number;
  jsHeapMB: number | null;
  drawCalls: number;
  triangles: number;
  bufferW: number;
  bufferH: number;
  fps: number;
  targetFps: number;
  resolutionScale: number;
  frameMs: number;
  cpuMs: number;
  gpuMs: number | null;
}

export interface EngineCallbacks {
  onSelect: (id: string | null) => void;
  onObjectTransform: (id: string, pos: [number, number, number], rotY: number, scale: number) => void;
  onCamera: (pos: [number, number, number], target: [number, number, number]) => void;
}

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    contrast: { value: 1 },
    saturation: { value: 1 },
    temperature: { value: 0 },
    vignette: { value: 0.2 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float contrast, saturation, temperature, vignette; varying vec2 vUv;
  void main(){
    vec4 c = texture2D(tDiffuse, vUv);
    vec3 col = (c.rgb - 0.5) * contrast + 0.5;
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(l), col, saturation);
    col *= vec3(1.0 + 0.08 * temperature, 1.0, 1.0 - 0.08 * temperature);
    float d = distance(vUv, vec2(0.5));
    col *= 1.0 - vignette * smoothstep(0.35, 0.85, d);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
  }`,
};

type Owned = { id: string; root: THREE.Object3D };

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private gizmo: TransformControls;
  private composer!: EffectComposer;
  private bloom!: UnrealBloomPass;
  private gtao: GTAOPass | null = null;
  private grade!: ShaderPass;
  private sun = new THREE.DirectionalLight("#ffffff", 3);
  private sky = new Sky();
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private hdriTex: THREE.Texture | null = null;
  private hdriEnv: THREE.WebGLRenderTarget | null = null;
  private groundMat!: THREE.MeshStandardMaterial;
  private groundUniforms = { uWet: { value: 0 }, uPuddles: { value: 0 }, uDust: { value: 0 }, uRough: { value: 1 }, uPuddleMap: { value: null as THREE.Texture | null } };
  private objects = new Map<string, Owned>();
  private importedModels = new Map<string, THREE.Object3D>();
  private facadeCache = new Map<number, ReturnType<typeof makeFacade>>();
  private state: SceneState | null = null;
  private composerKey = "";
  private envKey = "";
  private raf = 0;
  private ro: ResizeObserver;
  private fps = 0;
  private frames = 0;
  private lastFpsT = performance.now();
  private anisotropy: number;
  private selected: string | null = null;
  private disposed = false;
  private ready = false;
  private mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches);
  private policy = renderingPolicy(this.mobile);
  private adaptive = new AdaptiveResolution(this.policy.targetFps);
  private lastRender = 0;
  private frameMs = 0;
  private cpuMs = 0;
  private gpuMs: number | null = null;
  private hidden = false;
  private gpuTimer: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private gpuQueries: WebGLQuery[] = [];
  private spikes: Array<{ intervalMs: number; cpuMs: number; objects: number; programs: number }> = [];
  // ---------- play mode ----------
  private playing = false;
  private player: THREE.Group | null = null;
  private colliders: THREE.Box3[] = [];
  private move = { x: 0, y: 0 };
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0.25;
  private velY = 0;
  private wantJump = false;
  private lastT = performance.now();
  private onKey = (e: KeyboardEvent) => {
    if (!this.playing) return;
    if ((e.target as HTMLElement | null)?.closest("input,textarea,select")) return;
    const k = e.key.toLowerCase();
    if (e.type === "keydown") { this.keys.add(k); if (k === " ") { this.wantJump = true; e.preventDefault(); } } else this.keys.delete(k);
  };

  constructor(private canvas: HTMLCanvasElement, private cb: EngineCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: true, stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.anisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), this.mobile ? 2 : 16);
    this.gpuTimer = this.renderer.getContext().getExtension("EXT_disjoint_timer_query_webgl2") as typeof this.gpuTimer;
    this.pmrem = new THREE.PMREMGenerator(this.renderer);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 1;
    this.controls.maxDistance = 150;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener("end", () => {
      const p = this.camera.position, t = this.controls.target;
      this.cb.onCamera([p.x, p.y, p.z], [t.x, t.y, t.z]);
    });

    this.gizmo = new TransformControls(this.camera, canvas);
    this.gizmo.setSize(1.3);
    this.gizmo.addEventListener("dragging-changed", (e) => {
      this.controls.enabled = !(e as unknown as { value: boolean }).value;
      if (!(e as unknown as { value: boolean }).value) this.emitTransform();
    });
    this.scene.add(this.gizmo.getHelper());

    this.buildWorld();
    this.attachPicking();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement ?? canvas);
    this.loop();
  }

  // ---------- world ----------
  private buildWorld() {
    this.sky.scale.setScalar(4000);
    this.scene.add(this.sky);

    const s = this.sun;
    s.castShadow = true;
    s.shadow.camera.left = -35; s.shadow.camera.right = 35;
    s.shadow.camera.top = 35; s.shadow.camera.bottom = -35;
    s.shadow.camera.near = 1; s.shadow.camera.far = 200;
    this.scene.add(s, s.target);

    // Road with wet/dust/puddle shader
    const asphalt = makeAsphalt(this.anisotropy, this.mobile ? 512 : 1024);
    for (const t of Object.values(asphalt)) t.repeat.set(8, 30);
    this.groundUniforms.uPuddleMap.value = makePuddleMask();
    this.groundMat = new THREE.MeshStandardMaterial({ ...asphalt, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.8, 0.8) });
    const u = this.groundUniforms;
    this.groundMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uWet, uPuddles, uDust, uRough; uniform sampler2D uPuddleMap;")
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          float pm = texture2D(uPuddleMap, vMapUv * vec2(0.09, 0.03)).r;
          float pth = 1.0 - uPuddles * 0.55;
          float puddle = smoothstep(pth - 0.015, pth + 0.05, pm) * step(0.001, uPuddles);
          float wetAmt = clamp(max(uWet, puddle), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.95, 0.9, 0.82) + 0.12, uDust * (1.0 - wetAmt));
          diffuseColor.rgb *= mix(1.0, 0.42, wetAmt);`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          roughnessFactor *= uRough;
          roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.3, uWet * (1.0 - puddle));
          roughnessFactor = mix(roughnessFactor, 1.0, uDust * 0.5 * (1.0 - wetAmt));
          roughnessFactor = mix(roughnessFactor, 0.015, puddle);`,
        )
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize(mix(normal, normalize(vNormal), puddle));");
    };
    const road = new THREE.Mesh(new THREE.PlaneGeometry(14, 200), this.groundMat);
    road.rotation.x = -Math.PI / 2;
    road.receiveShadow = true;
    road.name = "Route";
    this.scene.add(road);

    const markings = new THREE.Mesh(
      new THREE.PlaneGeometry(0.3, 200),
      new THREE.MeshStandardMaterial({ map: (() => { const t = makeRoadMarkings(this.anisotropy); t.repeat.set(1, 40); return t; })(), transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    markings.rotation.x = -Math.PI / 2;
    markings.position.y = 0.005;
    markings.receiveShadow = true;
    this.scene.add(markings);

    const conc = makeConcrete(this.anisotropy);
    for (const t of Object.values(conc)) t.repeat.set(2, 50);
    const swMat = new THREE.MeshStandardMaterial({ ...conc, roughness: 0.9 });
    for (const side of [-1, 1]) {
      const sw = new THREE.Mesh(new THREE.BoxGeometry(4, 0.18, 200), swMat);
      sw.position.set(side * 9, 0.09, 0);
      sw.receiveShadow = true; sw.castShadow = true;
      this.scene.add(sw);
    }
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: "#4a4438", roughness: 1 }));
    grass.rotation.x = -Math.PI / 2; grass.position.y = -0.01; grass.receiveShadow = true;
    this.scene.add(grass);
  }

  private facade(seed: number) {
    let f = this.facadeCache.get(seed);
    if (!f) { f = makeFacade(this.anisotropy, seed); this.facadeCache.set(seed, f); }
    return f;
  }

  private buildObject(o: SceneObject): THREE.Object3D {
    const g = new THREE.Group();
    g.name = o.name;
    if (o.kind === "building") {
      const seed = o.id.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % 7;
      const f = this.facade(seed);
      const map = f.map.clone(), rough = f.roughnessMap.clone(), emi = f.emissiveMap.clone();
      for (const t of [map, rough, emi]) { t.repeat.set(2, Math.max(1, Math.round(o.scale / 3))); t.needsUpdate = true; }
      const mat = new THREE.MeshStandardMaterial({ map, roughnessMap: rough, emissiveMap: emi, emissive: new THREE.Color("#ffb766"), emissiveIntensity: 0, color: o.color, roughness: 1, metalness: 0 });
      const geo = new THREE.BoxGeometry(8, 1, 10);
      geo.translate(0, 0.5, 0);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = m.receiveShadow = true;
      m.userData["paint"] = true;
      g.add(m);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.4, 10.4), new THREE.MeshStandardMaterial({ color: "#6b6660", roughness: 0.9 }));
      roof.position.y = 1; roof.castShadow = true; roof.userData["roof"] = true;
      g.add(roof);
    } else if (o.kind === "car") {
      const paint = new THREE.MeshPhysicalMaterial({ color: o.color, metalness: o.metalness, roughness: o.roughness, clearcoat: 1, clearcoatRoughness: 0.05 });
      const glass = new THREE.MeshPhysicalMaterial({ color: "#0b0f14", metalness: 0, roughness: 0.02, transmission: 0, clearcoat: 1 });
      const tire = new THREE.MeshStandardMaterial({ color: "#151515", roughness: 0.9 });
      const rim = new THREE.MeshStandardMaterial({ color: "#c8ccd0", metalness: 1, roughness: 0.25 });
      const body = new THREE.Mesh(new RoundedBoxGeometry(1.9, 0.7, 4.4, 4, 0.22), paint);
      body.position.y = 0.65; body.userData["paint"] = true;
      const cabin = new THREE.Mesh(new RoundedBoxGeometry(1.65, 0.6, 2.3, 4, 0.25), glass);
      cabin.position.set(0, 1.18, -0.25);
      g.add(body, cabin);
      for (const [x, z] of [[-0.88, 1.35], [0.88, 1.35], [-0.88, -1.4], [0.88, -1.4]] as const) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 28), tire);
        w.rotation.z = Math.PI / 2; w.position.set(x, 0.36, z);
        const r = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.27, 20), rim);
        r.rotation.z = Math.PI / 2; r.position.copy(w.position);
        g.add(w, r);
      }
      const hl = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#fff4e0", emissiveIntensity: 3 });
      const tl = new THREE.MeshStandardMaterial({ color: "#400", emissive: "#ff1a1a", emissiveIntensity: 2 });
      for (const x of [-0.65, 0.65]) {
        const h = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.12, 0.05), hl); h.position.set(x, 0.75, 2.2);
        const t = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.12, 0.05), tl); t.position.set(x, 0.8, -2.2);
        g.add(h, t);
      }
      g.traverse((c) => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.receiveShadow = true; } });
    } else if (o.kind === "lamp") {
      const metal = new THREE.MeshStandardMaterial({ color: o.color, metalness: o.metalness, roughness: o.roughness });
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 6, 12), metal);
      pole.position.y = 3; pole.userData["paint"] = true;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 1.6), metal); arm.position.set(0, 5.95, 0.75);
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.08, 0.6), new THREE.MeshStandardMaterial({ color: "#fff", emissive: "#ffd9a0", emissiveIntensity: 4 }));
      bulb.position.set(0, 5.88, 1.45); bulb.userData["bulb"] = true;
      const light = new THREE.SpotLight("#ffcf8f", 0, 18, 0.9, 0.6, 1.6);
      light.position.copy(bulb.position); light.target.position.set(0, 0, 1.6);
      light.userData["lamp"] = true;
      g.add(pole, arm, bulb, light, light.target);
      for (const c of [pole, arm]) { c.castShadow = true; }
    } else if (o.kind === "sphere") {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.MeshPhysicalMaterial({ color: o.color, metalness: o.metalness, roughness: o.roughness }));
      m.castShadow = m.receiveShadow = true; m.userData["paint"] = true;
      g.add(m);
        } else if (o.kind === "sculpt") {
      for (const p of o.parts ?? []) {
        const [sx, sy, sz] = p.size;
        const geo = p.shape === "box" ? new RoundedBoxGeometry(sx, sy, sz, 3, Math.min(sx, sy, sz) * 0.12)
          : p.shape === "sphere" ? new THREE.SphereGeometry(0.5, 48, 24)
          : p.shape === "cylinder" ? new THREE.CylinderGeometry(sx / 2, sx / 2, sy, 40)
          : p.shape === "cone" ? new THREE.ConeGeometry(sx / 2, sy, 40)
          : p.shape === "torus" ? new THREE.TorusGeometry(sx / 2, Math.max(0.01, sz / 2), 20, 48)
          : new THREE.CapsuleGeometry(sx / 2, Math.max(0.01, sy - sx), 10, 24);
        const mat = new THREE.MeshPhysicalMaterial({ color: p.color, metalness: p.metalness, roughness: p.roughness, clearcoat: p.metalness > 0.4 ? 0.6 : 0 });
        const m = new THREE.Mesh(geo, mat);
        if (p.shape === "sphere") m.scale.set(sx, sy, sz);
        m.position.set(...p.position); m.rotation.set(...p.rotation);
        m.castShadow = m.receiveShadow = true;
        g.add(m);
      }
    } else if (o.kind === "model") {
      const src = this.importedModels.get(o.id);
      if (src) g.add(src);
    }
    g.userData["objectId"] = o.id;
    return g;
  }

  private syncObjects(list: SceneObject[], prev: SceneObject[] | undefined) {
    const ids = new Set(list.map((o) => o.id));
    for (const [id, owned] of this.objects) {
      if (!ids.has(id)) { this.scene.remove(owned.root); this.objects.delete(id); if (this.selected === id) this.select(null); }
    }
    for (const o of list) {
      const before = prev?.find((p) => p.id === o.id);
      let owned = this.objects.get(o.id);
      const needsRebuild = !owned || (before && (before.kind !== o.kind || (o.kind === "building" && before.scale !== o.scale) || (o.kind === "sculpt" && before.parts !== o.parts)));
      if (needsRebuild) {
        if (owned) this.scene.remove(owned.root);
        owned = { id: o.id, root: this.buildObject(o) };
        this.objects.set(o.id, owned);
        this.scene.add(owned.root);
        if (this.selected === o.id) this.gizmo.attach(owned.root);
      }
      const r = owned!.root;
      r.visible = o.visible;
      r.position.set(...o.position);
      r.rotation.y = o.rotationY;
      if (o.kind === "building") { r.scale.set(1, 1, 1); r.children.forEach((c) => { if (c.userData["paint"]) c.scale.y = o.scale; if (c.userData["roof"]) c.position.y = o.scale; }); }
      else r.scale.setScalar(o.scale);
      r.traverse((c) => {
        if (!c.userData["paint"]) return;
        const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial;
        m.color.set(o.color);
        if (o.kind !== "building") { m.metalness = o.metalness; m.roughness = o.roughness; }
      });
    }
  }

  // ---------- state ----------
  setState(s: SceneState) {
    const prev = this.state;
    this.state = s;
    const r = this.renderer;
    r.toneMappingExposure = s.render.exposure;

    // Sun position & shadows
    const phi = THREE.MathUtils.degToRad(90 - s.sun.elevation);
    const theta = THREE.MathUtils.degToRad(s.sun.azimuth);
    const dir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    this.sun.position.copy(dir).multiplyScalar(80);
    this.sun.intensity = s.sun.elevation < -2 ? 0 : s.sun.intensity * THREE.MathUtils.smoothstep(s.sun.elevation, -2, 6);
    this.sun.color.set(s.sun.color);
    this.sun.shadow.bias = s.sun.shadowBias;
    this.sun.shadow.normalBias = s.sun.shadowNormalBias;
    this.sun.shadow.radius = s.sun.shadowRadius;
    if (this.sun.shadow.mapSize.x !== s.sun.shadowMapSize) {
      this.sun.shadow.mapSize.set(s.sun.shadowMapSize, s.sun.shadowMapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }

    // Night: street lamps and windows switch on
    const night = 1 - THREE.MathUtils.smoothstep(s.sun.elevation, -4, 8);
    this.scene.traverse((c) => {
      if (c.userData["lamp"]) (c as THREE.SpotLight).intensity = night * 40;
      if (c.userData["paint"] && (c as THREE.Mesh).isMesh) {
        const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (m.emissiveMap) m.emissiveIntensity = night * 1.2;
      }
    });

    // Sky + environment
    const u = this.sky.material.uniforms;
    u["turbidity"]!.value = s.environment.turbidity;
    u["rayleigh"]!.value = s.environment.rayleigh;
    u["mieCoefficient"]!.value = 0.005;
    u["mieDirectionalG"]!.value = 0.8;
    (u["sunPosition"]!.value as THREE.Vector3).copy(dir);
    this.sky.visible = !(s.environment.useHdri && this.hdriTex);
    const envKey = `${s.sun.azimuth}|${s.sun.elevation}|${s.environment.turbidity}|${s.environment.rayleigh}|${s.environment.useHdri && !!this.hdriTex}`;
    if (envKey !== this.envKey) { this.envKey = envKey; this.updateEnvironment(); }
    this.scene.environmentIntensity = s.environment.intensity;
    this.scene.fog = s.environment.fogDensity > 0 ? new THREE.FogExp2(s.environment.fogColor, s.environment.fogDensity) : null;

    // Ground
    this.groundUniforms.uWet.value = s.ground.wetness;
    this.groundUniforms.uPuddles.value = s.ground.puddles;
    this.groundUniforms.uDust.value = s.ground.dust;
    this.groundUniforms.uRough.value = s.ground.roughness;

    // Camera
    this.camera.fov = s.camera.fov;
    this.camera.updateProjectionMatrix();
    if (!prev || prev.camera.position.join() !== s.camera.position.join() || prev.camera.target.join() !== s.camera.target.join()) {
      const p = this.camera.position, t = this.controls.target;
      const same = Math.abs(p.x - s.camera.position[0]) < 1e-3 && Math.abs(t.x - s.camera.target[0]) < 1e-3 && Math.abs(p.z - s.camera.position[2]) < 1e-3;
      if (!same && !this.playing) { this.camera.position.set(...s.camera.position); this.controls.target.set(...s.camera.target); }
    }

    this.syncObjects(s.objects, prev?.objects);

    // Post-processing
    const key = `${s.render.aa}|${s.render.ao.enabled}|${s.render.bloom.enabled}`;
    if (key !== this.composerKey) { this.composerKey = key; this.buildComposer(); }
    if (!prev || prev.render.resolution !== s.render.resolution) this.resize();
    if (this.bloom) {
      this.bloom.strength = s.render.bloom.strength;
      this.bloom.radius = s.render.bloom.radius;
      this.bloom.threshold = s.render.bloom.threshold;
    }
    if (this.gtao) { this.gtao.updateGtaoMaterial({ radius: s.render.ao.radius }); this.gtao.blendIntensity = s.render.ao.intensity; }
    const gu = this.grade.uniforms;
    gu["contrast"]!.value = s.render.contrast;
    gu["saturation"]!.value = s.render.saturation;
    gu["temperature"]!.value = s.render.temperature;
    gu["vignette"]!.value = s.render.vignette;
  }

  private updateEnvironment() {
    const old = this.envRT;
    if (this.state?.environment.useHdri && this.hdriTex) {
      this.scene.background = this.hdriTex;
      this.envRT = null;
      this.scene.environment = this.hdriEnv?.texture ?? null;
    } else {
      this.scene.background = null;
      const envScene = new THREE.Scene();
      const sky = new Sky();
      sky.scale.setScalar(1000);
      for (const [k, v] of Object.entries(this.sky.material.uniforms)) {
        const val = v.value as unknown;
        sky.material.uniforms[k]!.value = val instanceof THREE.Vector3 ? val.clone() : val;
      }
      envScene.add(sky);
      this.envRT = this.pmrem.fromScene(envScene, 0, 0.1, 2000);
      this.scene.environment = this.envRT.texture;
      sky.geometry.dispose(); sky.material.dispose();
    }
    old?.dispose();
  }

  private buildComposer() {
    const s = this.state;
    if (!s) return;
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      this.composer.dispose();
    }
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const aa = this.mobile && s.render.aa !== "none" ? "fxaa" : s.render.aa;
    const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), { type: THREE.HalfFloatType, samples: aa === "msaa" ? 4 : 0 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = null;
    if (s.render.ao.enabled) {
      this.gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
      const aoResize = this.gtao.setSize.bind(this.gtao);
      this.gtao.setSize = (w, h) => aoResize(Math.max(1, Math.round(w * this.policy.postScale)), Math.max(1, Math.round(h * this.policy.postScale)));
      this.gtao.output = GTAOPass.OUTPUT.Default;
      this.composer.addPass(this.gtao);
    }
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.2, 0.4, 0.9);
    const bloomResize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bloomResize(Math.max(1, Math.round(w * this.policy.postScale)), Math.max(1, Math.round(h * this.policy.postScale)));
    this.bloom.enabled = s.render.bloom.enabled;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    if (aa === "smaa") this.composer.addPass(new SMAAPass());
    if (aa === "fxaa") this.composer.addPass(new FXAAPass());
    this.resize();
    this.adaptive.resetSamples();
  }

  private resize(fullQuality = false) {
    const parent = this.canvas.parentElement;
    if (!parent || !this.state || !this.composer) return;
    const w = parent.clientWidth, h = parent.clientHeight;
    if (!w || !h) return;
    const requested = pixelRatioFor(this.state.render.resolution, w, h, window.devicePixelRatio || 1, this.mobile);
    const pr = fullQuality ? requested : Math.min(requested, this.policy.maxPixelRatio) * this.adaptive.scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------- interaction ----------
  private attachPicking() {
    let down: { x: number; y: number; t: number } | null = null;
    this.canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    this.canvas.addEventListener("pointerup", (e) => {
      if (!down || this.gizmo.dragging || this.playing) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved > 6 || performance.now() - down.t > 400) return;
      const rect = this.canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, this.camera);
      const roots = [...this.objects.values()].map((o) => o.root);
      const hit = ray.intersectObjects(roots, true)[0];
      let id: string | null = null;
      let n: THREE.Object3D | null = hit?.object ?? null;
      while (n) { if (n.userData["objectId"]) { id = n.userData["objectId"] as string; break; } n = n.parent; }
      this.select(id);
      this.cb.onSelect(id);
    });
  }

  select(id: string | null) {
    this.selected = id;
    const o = id ? this.objects.get(id) : undefined;
    if (o) this.gizmo.attach(o.root); else this.gizmo.detach();
  }

  setGizmoMode(mode: "translate" | "rotate" | "scale") {
    this.gizmo.setMode(mode);
    this.gizmo.showX = mode !== "rotate"; this.gizmo.showZ = mode !== "rotate"; this.gizmo.showY = true;
    if (mode === "translate") this.gizmo.showY = true;
  }

  private emitTransform() {
    const id = this.selected; if (!id) return;
    const o = this.objects.get(id); if (!o) return;
    const so = this.state?.objects.find((x) => x.id === id);
    const scale = so?.kind === "building" ? (so.scale * o.root.scale.y) : o.root.scale.x;
    this.cb.onObjectTransform(id, [o.root.position.x, Math.max(0, o.root.position.y), o.root.position.z], o.root.rotation.y, scale);
  }

  // ---------- play ----------
  isPlaying() { return this.playing; }
  setPlaying(on: boolean) {
    if (on === this.playing || !this.state) return;
    this.playing = on;
    this.controls.enabled = !on;
    if (on) {
      this.gizmo.detach();
      this.colliders = [...this.objects.values()].filter((o) => o.root.visible).map((o) => new THREE.Box3().setFromObject(o.root));
      const g = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: this.state.game.playerColor, roughness: 0.6 });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 1.1, 6, 16), mat); body.position.y = 0.87; body.castShadow = true;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), new THREE.MeshStandardMaterial({ color: "#e0b89a", roughness: 0.7 })); head.position.set(0, 1.62, 0.05); head.castShadow = true;
      g.add(body, head);
      g.position.set(...this.state.game.spawn);
      this.scene.add(g); this.player = g; this.velY = 0;
      this.yaw = Math.atan2(this.camera.position.x - g.position.x, this.camera.position.z - g.position.z);
      window.addEventListener("keydown", this.onKey); window.addEventListener("keyup", this.onKey);
    } else {
      if (this.player) { this.scene.remove(this.player); this.player.traverse((c) => { const m = c as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); }); }
      this.player = null; this.keys.clear(); this.move = { x: 0, y: 0 };
      window.removeEventListener("keydown", this.onKey); window.removeEventListener("keyup", this.onKey);
      if (this.state) { this.camera.position.set(...this.state.camera.position); this.controls.target.set(...this.state.camera.target); }
      if (this.selected) this.select(this.selected);
    }
  }
  /** Virtual joystick: x right, y forward, each -1..1. */
  setMoveInput(x: number, y: number) { this.move = { x, y }; }
  look(dx: number, dy: number) { this.yaw -= dx * 0.005; this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.004, -0.4, 1.2); }
  jump() { this.wantJump = true; }

  private stepPlayer(dt: number) {
    const p = this.player, s = this.state; if (!p || !s) return;
    const k = this.keys;
    let ix = this.move.x + (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("q") || k.has("arrowleft") ? 1 : 0);
    let iy = this.move.y + (k.has("w") || k.has("z") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0);
    const len = Math.hypot(ix, iy); if (len > 1) { ix /= len; iy /= len; }
    const speed = s.game.playerSpeed * (k.has("shift") ? s.game.runMultiplier : 1);
    // camera-relative: forward = away from camera
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const dx = (fx * iy - fz * ix) * speed * dt, dz = (fz * iy + fx * ix) * speed * dt;
    const tryMove = (nx: number, nz: number) => {
      const b = new THREE.Box3(new THREE.Vector3(nx - 0.32, p.position.y + 0.3, nz - 0.32), new THREE.Vector3(nx + 0.32, p.position.y + 1.7, nz + 0.32));
      return !this.colliders.some((c) => c.intersectsBox(b));
    };
    if (tryMove(p.position.x + dx, p.position.z)) p.position.x += dx;
    if (tryMove(p.position.x, p.position.z + dz)) p.position.z += dz;
    if (Math.abs(dx) + Math.abs(dz) > 1e-4) p.rotation.y = Math.atan2(dx, dz);
    // gravity + jump on ground plane
    const grounded = p.position.y <= 0.001;
    if (this.wantJump && grounded) this.velY = s.game.jumpVelocity;
    this.wantJump = false;
    this.velY -= 18 * dt; p.position.y = Math.max(0, p.position.y + this.velY * dt); if (p.position.y === 0) this.velY = Math.max(0, this.velY);
    // third-person camera
    const d = s.game.cameraDistance;
    const target = new THREE.Vector3(p.position.x, p.position.y + 1.5, p.position.z);
    const want = new THREE.Vector3(target.x + Math.sin(this.yaw) * Math.cos(this.pitch) * d, target.y + Math.sin(this.pitch) * d, target.z + Math.cos(this.yaw) * Math.cos(this.pitch) * d);
    want.y = Math.max(0.3, want.y);
    this.camera.position.lerp(want, 1 - Math.exp(-12 * dt));
    this.camera.lookAt(target);
  }

  // ---------- assets ----------
  async importGLB(file: File, id: string): Promise<void> {
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(await file.arrayBuffer(), "");
    const root = gltf.scene;
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const k = 4 / Math.max(size.x, size.y, size.z, 0.001);
    root.scale.setScalar(k);
    root.position.y = -box.min.y * k;
    root.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = m.receiveShadow = true;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.anisotropy = this.anisotropy;
    });
    this.importedModels.set(id, root);
  }

  async loadHdri(file: File) {
    const url = URL.createObjectURL(file);
    try {
      const t = await new HDRLoader().loadAsync(url);
      t.mapping = THREE.EquirectangularReflectionMapping;
      this.hdriTex?.dispose(); this.hdriEnv?.dispose();
      this.hdriTex = t;
      this.hdriEnv = this.pmrem.fromEquirectangular(t);
      this.envKey = "";
      if (this.state) this.setState(this.state);
    } finally { URL.revokeObjectURL(url); }
  }

  /** Apply an image file as a PBR map on the selected object (or the road). */
  async applyTexture(file: File, slot: "map" | "normalMap" | "roughnessMap" | "metalnessMap" | "aoMap", target: string | null) {
    const bmp = await createImageBitmap(file, { imageOrientation: "flipY" });
    const t = new THREE.Texture(bmp);
    t.flipY = false;
    t.colorSpace = slot === "map" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = this.anisotropy;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    const apply = (m: THREE.MeshStandardMaterial) => { m[slot]?.dispose(); m[slot] = t; m.needsUpdate = true; };
    if (!target) { t.repeat.set(8, 30); apply(this.groundMat); return; }
    this.objects.get(target)?.root.traverse((c) => { if (c.userData["paint"]) apply((c as THREE.Mesh).material as THREE.MeshStandardMaterial); });
  }

  // ---------- memory ----------
  memory(): MemoryReport {
    const seenTex = new Set<THREE.Texture>(), seenGeo = new Set<THREE.BufferGeometry>();
    let tex = 0, geo = 0;
    const texBytes = (t: THREE.Texture) => {
      if (seenTex.has(t)) return; seenTex.add(t);
      const img = t.image as { width?: number; height?: number } | null;
      const w = img?.width ?? 0, h = img?.height ?? 0;
      const bpp = t.type === THREE.HalfFloatType ? 8 : t.type === THREE.FloatType ? 16 : 4;
      tex += w * h * bpp * (t.generateMipmaps ? 1.33 : 1);
    };
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !seenGeo.has(m.geometry)) {
        seenGeo.add(m.geometry);
        for (const a of Object.values(m.geometry.attributes)) geo += (a as THREE.BufferAttribute).array?.byteLength ?? 0;
        geo += m.geometry.index?.array.byteLength ?? 0;
      }
      if (m.material) for (const mat of Array.isArray(m.material) ? m.material : [m.material]) for (const v of Object.values(mat)) if (v instanceof THREE.Texture) texBytes(v);
    });
    for (const u of Object.values(this.groundUniforms)) if (u.value instanceof THREE.Texture) texBytes(u.value);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const px = size.x * size.y;
    const s = this.state;
    const samples = !this.mobile && s?.render.aa === "msaa" ? 4 : 1;
    // composer: 2 ping-pong HalfFloat RGBA (+MSAA), bloom mip chain ~1.4x, GTAO normals/depth ~2x, default framebuffer RGBA+depth
    const postArea = this.policy.postScale ** 2;
    let targets = px * 8 * 2 * samples + px * 8 * 0.7 * postArea + px * 8;
    if (s?.render.ao.enabled) targets += px * 12 * postArea;
    const sm = this.sun.shadow.mapSize.x; targets += sm * sm * 4;
    targets += (this.envRT ? 256 * 256 * 6 * 8 * 1.5 : 0) + (this.hdriEnv ? 256 * 256 * 6 * 8 * 1.5 : 0);
    const MB = 1024 * 1024;
    const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const info = this.renderer.info.render;
    return {
      texturesMB: tex / MB, geometryMB: geo / MB, targetsMB: targets / MB,
      totalMB: (tex + geo + targets) / MB + (heap ? heap.usedJSHeapSize / MB : 0),
      jsHeapMB: heap ? heap.usedJSHeapSize / MB : null,
      drawCalls: info.calls, triangles: info.triangles, bufferW: size.x, bufferH: size.y, fps: this.fps,
      targetFps: this.policy.targetFps, resolutionScale: this.adaptive.scale, frameMs: this.frameMs, cpuMs: this.cpuMs, gpuMs: this.gpuMs,
    };
  }

  /** Free GPU resources not referenced by the current scene. */
  cleanup(): number {
    let freed = 0;
    for (const [id] of this.importedModels) if (!this.objects.has(id)) { this.importedModels.get(id)?.traverse((c) => { const m = c as THREE.Mesh; m.geometry?.dispose(); }); this.importedModels.delete(id); freed++; }
    this.renderer.renderLists.dispose();
    this.renderer.info.reset();
    return freed;
  }

  screenshot(max = 1024): string {
    const src = this.canvas;
    const k = Math.min(1, max / Math.max(src.width, src.height));
    const c = document.createElement("canvas");
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.8);
  }

  /** Full-resolution still at the current render resolution (e.g. 4K). */
  exportStill(): string {
    try {
      this.resize(true);
      this.composer?.render();
      return this.canvas.toDataURL("image/png");
    } finally { this.resize(); this.adaptive.resetSamples(); }
  }

  performanceReport(): string {
    const m = this.memory();
    return ["# Lumen performance", `- Device policy: ${this.mobile ? "mobile" : "desktop"}`,
      `- Renderer: ${this.renderer.getContext().getParameter(this.renderer.getContext().RENDERER)}`,
      `- FPS: ${m.fps.toFixed(1)} / ${m.targetFps}`, `- Buffer: ${m.bufferW}×${m.bufferH}; adaptive scale: ${Math.round(m.resolutionScale * 100)}%`,
      `- Frame interval: ${m.frameMs.toFixed(2)} ms; CPU submission: ${m.cpuMs.toFixed(2)} ms; GPU: ${m.gpuMs === null ? "timer unavailable (interval-based adaptation)" : `${m.gpuMs.toFixed(2)} ms`}`,
      "- Frame interval includes display wait and other page work; CPU submission is not GPU time.",
      `- Calls: ${m.drawCalls}; triangles: ${m.triangles}; estimated memory: ${m.totalMB.toFixed(1)} MB`,
      `- Camera: ${this.camera.position.toArray().map((n) => n.toFixed(2)).join(", ")}`,
      "## Recent slow frames (interval / CPU / objects / compiled programs)",
      ...this.spikes.map((s) => `- ${s.intervalMs.toFixed(1)} ms / ${s.cpuMs.toFixed(1)} ms / ${s.objects} / ${s.programs}`)].join("\n");
  }

  private readGpuTimer() {
    const gl = this.renderer.getContext();
    if (!(gl instanceof WebGL2RenderingContext)) return;
    const timer = this.gpuTimer;
    if (!timer) return;
    if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
      for (const query of this.gpuQueries) gl.deleteQuery(query);
      this.gpuQueries = [];
      this.gpuMs = null;
      return;
    }
    const query = this.gpuQueries[0];
    if (query && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
      this.gpuMs = Number(gl.getQueryParameter(query, gl.QUERY_RESULT)) / 1e6;
      gl.deleteQuery(query);
      this.gpuQueries.shift();
    }
  }

  // ---------- loop ----------
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.composer) return;
    const now0 = performance.now();
    if (document.hidden) { this.hidden = true; return; }
    if (this.hidden) {
      this.hidden = false;
      this.lastT = now0; this.lastRender = 0; this.lastFpsT = now0; this.frames = 0;
      this.adaptive.resetSamples();
    }
    if (!frameDue(now0, this.lastRender, this.policy.targetFps)) return;
    const interval = this.lastRender ? now0 - this.lastT : 1000 / this.policy.targetFps;
    this.lastRender = now0 - ((now0 - this.lastRender) % (1000 / this.policy.targetFps));
    const dt = Math.min((now0 - this.lastT) / 1000, 0.05); this.lastT = now0;
    this.readGpuTimer();
    if (this.playing) this.stepPlayer(dt); else this.controls.update();
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    const gl = this.renderer.getContext();
    const gl2 = gl instanceof WebGL2RenderingContext ? gl : null;
    const query = gl2 && this.gpuTimer && this.gpuQueries.length < 4 ? gl2.createQuery() : null;
    if (query && gl2 && this.gpuTimer) gl2.beginQuery(this.gpuTimer.TIME_ELAPSED_EXT, query);
    this.composer.render();
    if (query && gl2 && this.gpuTimer) { gl2.endQuery(this.gpuTimer.TIME_ELAPSED_EXT); this.gpuQueries.push(query); }
    this.cpuMs = performance.now() - now0;
    this.frameMs = interval;
    if (import.meta.env.DEV && interval > 1000 / this.policy.targetFps * 1.5) {
      this.spikes.push({ intervalMs: interval, cpuMs: this.cpuMs, objects: this.objects.size, programs: this.renderer.info.programs?.length ?? 0 });
      if (this.spikes.length > 20) this.spikes.shift();
    }
    if (this.adaptive.observe(interval, this.gpuMs ?? this.cpuMs)) this.resize();
    this.frames++;
    const now = performance.now();
    if (now - this.lastFpsT > 1000) { this.fps = (this.frames * 1000) / (now - this.lastFpsT); this.frames = 0; this.lastFpsT = now; }
    if (!this.ready) { this.ready = true; this.canvas.parentElement?.setAttribute("data-scene-ready", "true"); }
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKey); window.removeEventListener("keyup", this.onKey);
    this.ro.disconnect();
    this.gizmo.dispose(); this.controls.dispose();
    const gl = this.renderer.getContext();
    if (gl instanceof WebGL2RenderingContext) for (const query of this.gpuQueries) gl.deleteQuery(query);
    if (this.composer) for (const pass of this.composer.passes) pass.dispose();
    this.composer?.dispose(); this.pmrem.dispose(); this.envRT?.dispose();
    this.scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); });
    this.renderer.dispose();
  }
}
