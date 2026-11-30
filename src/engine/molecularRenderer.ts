import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Atom,
  AtomLabel,
  DockingBox,
  HoverAtomInfo,
  HydrogenBond,
  MolecularModel,
  RenderOptions,
  SecondaryStructure,
  StericClash,
  ViewportTheme,
} from '../types/molecular';
import {
  bFactorToColor,
  CHAIN_PALETTE,
  getElementColor,
  getElementRadius,
  hydrophobicityToColor,
  SS_COLORS,
} from './constants';
import { SelectionMap } from './selectionParser';
import { buildGaussianSurfaceGeometry } from './surfaceBuilder';

// Pre-allocated scratch math helpers (zero GC inside render/update loops)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();

const THEME_BG: Record<ViewportTheme, number> = {
  obsidian: 0x0a0d14,
  clinical: 0xf1f5f9,
  publication: 0xffffff,
};

interface PickEntry {
  modelId: string;
  modelName: string;
  atomIndex: number;
  atom: Atom;
}

export interface ProjectedLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface RendererCallbacks {
  onHoverAtom?: (info: HoverAtomInfo | null) => void;
  onSelectAtom?: (modelId: string, atom: Atom, additive: boolean) => void;
  onPivotChanged?: (point: [number, number, number], label: string) => void;
  onLabelsProjected?: (labels: ProjectedLabel[]) => void;
}

export class MolecularRenderer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private isSoftwareGl: boolean;
  private callbacks: RendererCallbacks;

  private rootGroup = new THREE.Group();
  private modelsGroup = new THREE.Group();
  private interactionsGroup = new THREE.Group();
  private dockingBoxGroup = new THREE.Group();
  private approachPathGroup = new THREE.Group();
  private pickingGroup = new THREE.Group();

  private pickEntries: PickEntry[] = [];
  private pickMesh: THREE.InstancedMesh | null = null;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private lastHoverTime = 0;
  private pointerDownPos = { x: 0, y: 0 };

  // On-demand coalesced rendering + software-GL fence sync
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private disposed = false;

  // Smooth damped camera transitions & optional cinematic auto-orbit
  private camAnimActive = false;
  private autoOrbitEnabled = false;
  private camTargetPos = new THREE.Vector3();
  private camTargetLook = new THREE.Vector3();
  private lastAnimTime = 0;

  // Shared geometries & materials
  private unitSphereGeo: THREE.SphereGeometry;
  private unitCylinderGeo: THREE.CylinderGeometry;
  private pickSphereGeo: THREE.SphereGeometry;

  private currentLabels: AtomLabel[] = [];
  private currentRenderOptions: RenderOptions = {
    theme: 'obsidian',
    depthCueing: true,
    silhouette: true,
    ambientOcclusion: true,
    showHbonds: true,
    showClashes: true,
  };

  private resizeObserver: ResizeObserver;
  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private pocketLight: THREE.PointLight;
  private envTexture: THREE.Texture | null = null;

  constructor(container: HTMLElement, callbacks: RendererCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    // Detect software WebGL (SwiftShader / llvmpipe / WARP) via renderer string
    this.isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(THEME_BG.obsidian);
    this.scene.fog = new THREE.FogExp2(THEME_BG.obsidian, 0.0085);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.2, 400);
    this.camera.position.set(0, 6, 44);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2.5)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // Procedural Studio Environment (RoomEnvironment) for realistic specular highlights
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    pmrem.dispose();

    // 4-Light Luminous BioVis Studio Rig (Warm Key + Cool Sky Fill + Teal Rim + Active Pocket Core Glow)
    this.keyLight = new THREE.DirectionalLight(0xfff7ed, 1.75);
    this.keyLight.position.set(22, 32, 28);
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.92);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
    this.rimLight.position.set(-24, -14, -26);
    this.scene.add(this.rimLight);

    this.pocketLight = new THREE.PointLight(0x22d3ee, 14, 24, 1.8);
    this.pocketLight.position.set(0, 1.5, 2.5);
    this.scene.add(this.pocketLight);

    // Scene hierarchy
    this.rootGroup.add(this.modelsGroup);
    this.rootGroup.add(this.interactionsGroup);
    this.rootGroup.add(this.dockingBoxGroup);
    this.rootGroup.add(this.approachPathGroup);
    this.rootGroup.add(this.pickingGroup);
    this.scene.add(this.rootGroup);

    // High-resolution instancing geometries on GPU
    const sphereSegs = this.isSoftwareGl ? 14 : 24;
    this.unitSphereGeo = new THREE.SphereGeometry(1, sphereSegs, Math.max(10, sphereSegs - 4));
    this.unitCylinderGeo = new THREE.CylinderGeometry(1, 1, 1, this.isSoftwareGl ? 8 : 14, 1, false);
    this.pickSphereGeo = new THREE.SphereGeometry(1, 8, 6);

    // OrbitControls (Left=Orbit, Right/Middle=Pan, Wheel=Zoom)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.07;
    this.controls.autoRotateSpeed = 0.85;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 1.1;
    this.controls.panSpeed = 0.8;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 220;

    this.controls.addEventListener('start', () => {
      this.camAnimActive = false;
    });
    this.controls.addEventListener('change', () => {
      this.projectLabels();
      this.requestRender();
    });

    // Raycaster dedicated to picking layer 1
    this.raycaster.layers.set(1);

    // Bind pointer events
    const dom = this.renderer.domElement;
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('pointerleave', this.handlePointerLeave);
    dom.addEventListener('contextmenu', this.handleContextMenu);
    dom.addEventListener('webglcontextlost', this.handleContextLost);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.requestRender();
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
  };

  private handleContextRestored = () => {
    this.requestRender();
  };

  private handleResize() {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.projectLabels();
    this.requestRender();
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  public requestRender() {
    if (this.disposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = requestAnimationFrame(() => {
      if (this.disposed) return;
      this.renderDirty = false;

      let keepAnimating = false;
      if (this.camAnimActive) {
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.008, (now - this.lastAnimTime) / 1000));
        this.lastAnimTime = now;
        const lambda = 7.5;
        this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.camTargetPos.x, lambda, dt);
        this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.camTargetPos.y, lambda, dt);
        this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.camTargetPos.z, lambda, dt);
        this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.camTargetLook.x, lambda, dt);
        this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.camTargetLook.y, lambda, dt);
        this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.camTargetLook.z, lambda, dt);

        if (
          this.camera.position.distanceTo(this.camTargetPos) < 0.08 &&
          this.controls.target.distanceTo(this.camTargetLook) < 0.05
        ) {
          this.camera.position.copy(this.camTargetPos);
          this.controls.target.copy(this.camTargetLook);
          this.camAnimActive = false;
        } else {
          keepAnimating = true;
        }
      }

      if (this.autoOrbitEnabled && !this.isSoftwareGl) {
        this.controls.autoRotate = true;
        keepAnimating = true;
      } else {
        this.controls.autoRotate = false;
      }

      this.controls.update();
      this.projectLabels();
      this.renderer.render(this.scene, this.camera);

      const done = () => {
        this.renderBusy = false;
        if (this.renderDirty || keepAnimating) {
          this.requestRender();
        }
      };
      if (this.isSoftwareGl) this.afterDraw(done);
      else done();
    });
  }

  public setAutoOrbit(enabled: boolean) {
    this.autoOrbitEnabled = enabled && !this.isSoftwareGl;
    this.controls.autoRotate = this.autoOrbitEnabled;
    this.requestRender();
  }

  /**
   * Render a sleek translucent curved ligand approach funnel path into the binding pocket
   */
  public syncApproachPath(points: Array<[number, number, number]>, activeIndex: number) {
    this.disposeGroup(this.approachPathGroup);
    if (!points || points.length < 3) {
      this.requestRender();
      return;
    }

    const vecs = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const curve = new THREE.CatmullRomCurve3(vecs);
    const tubeGeo = new THREE.TubeGeometry(curve, 36, 0.09, 8, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    const tube = new THREE.Mesh(tubeGeo, tubeMat);
    tube.renderOrder = 3;
    this.approachPathGroup.add(tube);

    // Bright waypoint beads along the remaining path to pocket
    const beadCount = 8;
    const beadMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.65,
    });
    const beads = new THREE.InstancedMesh(this.unitSphereGeo, beadMat, beadCount);
    for (let i = 0; i < beadCount; i++) {
      const t = i / (beadCount - 1);
      const pt = curve.getPoint(t);
      _scale.setScalar(0.16);
      _quat.identity();
      _mat4.compose(pt, _quat, _scale);
      beads.setMatrixAt(i, _mat4);
    }
    beads.instanceMatrix.needsUpdate = true;
    this.approachPathGroup.add(beads);

    // Move active pocket core glow toward the final docked pocket coordinate
    const finalPt = vecs[vecs.length - 1];
    this.pocketLight.position.set(finalPt.x, finalPt.y + 1.2, finalPt.z + 1.8);
    const progress = points.length > 1 ? activeIndex / (points.length - 1) : 1;
    this.pocketLight.intensity = 8 + progress * 14;

    this.requestRender();
  }

  public setRenderOptions(opts: RenderOptions) {
    this.currentRenderOptions = { ...opts };
    const bgHex = THEME_BG[opts.theme];
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = opts.depthCueing ? new THREE.FogExp2(bgHex, 0.008) : null;

    if (opts.theme === 'obsidian') {
      this.fillLight.color.setHex(0xcbe5ff);
      this.fillLight.groundColor.setHex(0x1e293b);
      this.fillLight.intensity = opts.ambientOcclusion ? 0.72 : 1.05;
      this.keyLight.intensity = 1.55;
    } else {
      this.fillLight.color.setHex(0xffffff);
      this.fillLight.groundColor.setHex(0x94a3b8);
      this.fillLight.intensity = opts.ambientOcclusion ? 0.85 : 1.15;
      this.keyLight.intensity = 1.35;
    }
    this.requestRender();
  }

  /**
   * Apply subtle ChimeraX publication rim/silhouette contrast via PBR onBeforeCompile
   */
  private createMolecularMaterial(params: {
    roughness: number;
    metalness: number;
    vertexColors?: boolean;
    transparent?: boolean;
    opacity?: number;
    side?: THREE.Side;
    depthWrite?: boolean;
  }): THREE.MeshPhysicalMaterial {
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: params.roughness,
      metalness: params.metalness,
      clearcoat: params.transparent ? 0.2 : 0.45,
      clearcoatRoughness: 0.22,
      sheen: params.transparent ? 0.0 : 0.22,
      sheenColor: new THREE.Color(0xbae6fd),
      vertexColors: params.vertexColors ?? false,
      transparent: params.transparent ?? false,
      opacity: params.opacity ?? 1,
      side: params.side ?? THREE.FrontSide,
      depthWrite: params.depthWrite ?? true,
    });

    if (this.currentRenderOptions.silhouette && !params.transparent) {
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `
          float fresnelEdge = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
          float silhouetteDark = smoothstep(0.64, 0.96, fresnelEdge);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * 0.34, silhouetteDark * 0.65);
          #include <dithering_fragment>
          `
        );
      };
    }

    return mat;
  }

  private resolveAtomColor(
    model: MolecularModel,
    atom: Atom,
    selectedSet?: Set<number>
  ): string {
    if (selectedSet?.has(atom.id)) {
      return '#22D3EE'; // High-visibility cyan selection highlight
    }
    if (model.atomColorOverrides[atom.id]) {
      return model.atomColorOverrides[atom.id];
    }
    const scheme = model.representation.colorScheme;
    if (scheme === 'custom' && model.representation.customColor) {
      return model.representation.customColor;
    }
    if (scheme === 'element') {
      return getElementColor(atom.element, model.kind === 'ligand' || model.kind === 'pose' || atom.isHet);
    }
    if (scheme === 'ss') {
      if (atom.isHet) return getElementColor(atom.element, true);
      return SS_COLORS[atom.ss] ?? SS_COLORS.loop;
    }
    if (scheme === 'bfactor') {
      return bFactorToColor(atom.bFactor);
    }
    if (scheme === 'hydrophobicity') {
      return hydrophobicityToColor(atom.resName);
    }
    // Default: by chain
    const ci = Math.max(0, model.chains.indexOf(atom.chain));
    return CHAIN_PALETTE[ci % CHAIN_PALETTE.length];
  }

  private disposeGroup(group: THREE.Group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh || (obj as THREE.LineSegments).isLineSegments) {
          const m = obj as THREE.Mesh;
          // Do not dispose shared unit geometries
          if (
            m.geometry &&
            m.geometry !== this.unitSphereGeo &&
            m.geometry !== this.unitCylinderGeo &&
            m.geometry !== this.pickSphereGeo
          ) {
            m.geometry.dispose();
          }
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else if (m.material) {
            m.material.dispose();
          }
        }
      });
    }
  }

  /**
   * Rebuild visible macromolecular meshes from model state + selection + optional trajectory coords
   */
  public syncModels(
    models: MolecularModel[],
    selection: SelectionMap,
    coordOverrides?: Record<string, Float32Array>
  ) {
    this.disposeGroup(this.modelsGroup);
    this.disposeGroup(this.pickingGroup);
    this.pickEntries = [];
    this.pickMesh = null;

    for (const model of models) {
      if (!model.visible || model.atoms.length === 0) continue;

      const override = coordOverrides?.[model.id];
      const workingAtoms: Atom[] = override
        ? model.atoms.map((a, i) => ({
            ...a,
            x: override[i * 3],
            y: override[i * 3 + 1],
            z: override[i * 3 + 2],
          }))
        : model.atoms;

      const workingModel: MolecularModel = override ? { ...model, atoms: workingAtoms } : model;
      const selectedSet = selection.get(model.id);

      const modelGroup = new THREE.Group();
      modelGroup.name = model.id;

      // 1. Cartoon Ribbon representation (proteins)
      if (model.representation.cartoon && model.kind === 'receptor') {
        const cartoonGeo = this.buildCartoonGeometry(workingModel, selectedSet);
        if (cartoonGeo) {
          const mat = this.createMolecularMaterial({
            roughness: 0.42,
            metalness: 0.08,
            vertexColors: true,
          });
          const mesh = new THREE.Mesh(cartoonGeo, mat);
          mesh.castShadow = !this.isSoftwareGl;
          mesh.receiveShadow = !this.isSoftwareGl;
          modelGroup.add(mesh);
        }
      }

      // 2. Sticks / Ball-and-Stick representation (or auto-highlight selected residues as sticks!)
      const hasSelectedSubset = Boolean(selectedSet && selectedSet.size > 0 && selectedSet.size < workingAtoms.length);
      if (model.representation.sticks || hasSelectedSubset) {
        const subsetFilter = model.representation.sticks ? undefined : selectedSet;
        const stickGroup = this.buildSticksAndBalls(workingModel, selectedSet, subsetFilter);
        if (stickGroup) modelGroup.add(stickGroup);
      }

      // 3. Space-filling VDW Spheres
      if (model.representation.spheres) {
        const vdwMesh = this.buildVdwSpheres(workingModel, selectedSet);
        if (vdwMesh) modelGroup.add(vdwMesh);
      }

      // 4. Molecular Surface (SES Gaussian Surface Nets)
      if (model.representation.surface) {
        const surfGeo = buildGaussianSurfaceGeometry(
          workingAtoms,
          model.representation.surfaceColorMode,
          model.chains,
          this.isSoftwareGl ? 22 : 28
        );
        if (surfGeo) {
          const surfMat = this.createMolecularMaterial({
            roughness: 0.35,
            metalness: 0.04,
            vertexColors: true,
            transparent: model.representation.surfaceOpacity < 0.98,
            opacity: model.representation.surfaceOpacity,
            side: THREE.DoubleSide,
            depthWrite: model.representation.surfaceOpacity >= 0.95,
          });
          const surfMesh = new THREE.Mesh(surfGeo, surfMat);
          surfMesh.renderOrder = 2;
          modelGroup.add(surfMesh);
        }
      }

      this.modelsGroup.add(modelGroup);

      // Register atoms for fast layer-1 raycasting (CA + sidechains for receptors, all atoms for ligands)
      for (let i = 0; i < workingAtoms.length; i++) {
        const a = workingAtoms[i];
        const pickable =
          model.kind !== 'receptor' ||
          model.representation.sticks ||
          model.representation.spheres ||
          a.name === 'CA' ||
          selectedSet?.has(i) ||
          (a.element !== 'C' && a.name !== 'N' && a.name !== 'O');
        if (pickable) {
          this.pickEntries.push({
            modelId: model.id,
            modelName: model.name,
            atomIndex: i,
            atom: a,
          });
        }
      }
    }

    // Build single instanced invisible proxy mesh on layer 1 for instantaneous hover/click picking
    if (this.pickEntries.length > 0) {
      const pickMat = new THREE.MeshBasicMaterial({ visible: false });
      const pickMesh = new THREE.InstancedMesh(this.pickSphereGeo, pickMat, this.pickEntries.length);
      pickMesh.layers.set(1);
      pickMesh.frustumCulled = false;

      for (let i = 0; i < this.pickEntries.length; i++) {
        const a = this.pickEntries[i].atom;
        const r = a.isHet ? 0.85 : a.name === 'CA' ? 1.1 : 0.72;
        _v1.set(a.x, a.y, a.z);
        _scale.setScalar(r);
        _quat.identity();
        _mat4.compose(_v1, _quat, _scale);
        pickMesh.setMatrixAt(i, _mat4);
      }
      pickMesh.instanceMatrix.needsUpdate = true;
      this.pickMesh = pickMesh;
      this.pickingGroup.add(pickMesh);
    }

    this.projectLabels();
    this.requestRender();
  }

  /**
   * Sculpted Cartoon Ribbon Geometry Builder:
   * Sweeps elliptical α-helices, directional arrow β-sheets, and cylindrical loop tubes along Hermite/Catmull-Rom splines
   */
  private buildCartoonGeometry(
    model: MolecularModel,
    selectedSet?: Set<number>
  ): THREE.BufferGeometry | null {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    // Group protein residues with CA atoms per chain
    const byChain = new Map<string, Array<{ ca: Atom; o?: Atom; ss: SecondaryStructure; color: string }>>();
    for (const res of model.residues) {
      if (res.isHet || res.caIndex === undefined) continue;
      const ca = model.atoms[res.caIndex];
      const o = res.oIndex !== undefined ? model.atoms[res.oIndex] : undefined;
      // Check if any atom in residue is selected
      const resSelected = res.atomIndices.some((idx) => selectedSet?.has(idx));
      const color = resSelected ? '#22D3EE' : this.resolveAtomColor(model, ca, selectedSet);
      let list = byChain.get(res.chain);
      if (!list) {
        list = [];
        byChain.set(res.chain, list);
      }
      list.push({ ca, o, ss: res.ss, color });
    }

    const radialSegs = this.isSoftwareGl ? 6 : 12;
    const subStepsPerResidue = this.isSoftwareGl ? 4 : 7;

    for (const chainRes of byChain.values()) {
      chainRes.sort((a, b) => a.ca.resSeq - b.ca.resSeq);
      if (chainRes.length < 2) continue;

      // Split chain into continuous backbone segments (break if CA-CA gap > 5.0 A)
      const segments: Array<typeof chainRes> = [];
      let currentSeg: typeof chainRes = [chainRes[0]];
      for (let i = 1; i < chainRes.length; i++) {
        const prev = chainRes[i - 1].ca;
        const curr = chainRes[i].ca;
        const gap = Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
        if (gap > 5.5) {
          if (currentSeg.length >= 2) segments.push(currentSeg);
          currentSeg = [chainRes[i]];
        } else {
          currentSeg.push(chainRes[i]);
        }
      }
      if (currentSeg.length >= 2) segments.push(currentSeg);

      for (const seg of segments) {
        const caPoints = seg.map((r) => new THREE.Vector3(r.ca.x, r.ca.y, r.ca.z));
        // Gently smooth sheet CAs so beta-strands don't zig-zag sharply
        const smoothedPoints = caPoints.map((pt, idx) => {
          if (seg[idx].ss === 'sheet' && idx > 0 && idx < caPoints.length - 1) {
            return new THREE.Vector3()
              .addVectors(caPoints[idx - 1], caPoints[idx + 1])
              .multiplyScalar(0.25)
              .addScaledVector(pt, 0.5);
          }
          return pt.clone();
        });

        const curve = new THREE.CatmullRomCurve3(smoothedPoints, false, 'centripetal', 0.5);
        const totalSamples = (seg.length - 1) * subStepsPerResidue;

        const prevNormal = new THREE.Vector3(0, 1, 0);
        const baseVertOffset = positions.length / 3;

        for (let s = 0; s <= totalSamples; s++) {
          const u = s / totalSamples;
          const resFloat = u * (seg.length - 1);
          const resIdx = Math.min(seg.length - 1, Math.round(resFloat));
          const res = seg[resIdx];

          const p = curve.getPoint(u);
          const tangent = curve.getTangent(u).normalize();

          // Compute ribbon normal using carbonyl O vector when available, kept twist-free
          const desiredNormal = new THREE.Vector3();
          if (res.o) {
            desiredNormal.set(res.o.x - res.ca.x, res.o.y - res.ca.y, res.o.z - res.ca.z);
          } else {
            desiredNormal.copy(prevNormal);
          }
          // Project out tangent component
          desiredNormal.addScaledVector(tangent, -desiredNormal.dot(tangent));
          if (desiredNormal.lengthSq() < 0.001) {
            desiredNormal.set(1, 0, 0).cross(tangent);
            if (desiredNormal.lengthSq() < 0.001) desiredNormal.set(0, 0, 1).cross(tangent);
          }
          desiredNormal.normalize();
          if (s > 0 && desiredNormal.dot(prevNormal) < 0) {
            desiredNormal.negate();
          }
          if (s > 0) {
            desiredNormal.lerp(prevNormal, 0.55).normalize();
            desiredNormal.addScaledVector(tangent, -desiredNormal.dot(tangent)).normalize();
          }
          prevNormal.copy(desiredNormal);

          const binormal = new THREE.Vector3().crossVectors(tangent, desiredNormal).normalize();

          // Cross-section width & thickness by secondary structure
          let width = 0.28;
          let thickness = 0.28;
          if (res.ss === 'helix') {
            width = 1.05;
            thickness = 0.24;
          } else if (res.ss === 'sheet') {
            // Check if near C-terminal end of beta strand -> sculpt pointed arrowhead!
            const isEndOfSheet =
              resIdx === seg.length - 1 ||
              (resIdx + 1 < seg.length && seg[resIdx + 1].ss !== 'sheet');
            const localFrac = resFloat - Math.floor(resFloat);
            if (isEndOfSheet) {
              width = 1.65 * (1 - localFrac * 0.72);
              thickness = 0.22;
            } else {
              width = 1.1;
              thickness = 0.2;
            }
          }

          _color.set(res.color);

          for (let k = 0; k <= radialSegs; k++) {
            const theta = (k / radialSegs) * Math.PI * 2;
            const cosT = Math.cos(theta);
            const sinT = Math.sin(theta);

            const vx = p.x + desiredNormal.x * cosT * width + binormal.x * sinT * thickness;
            const vy = p.y + desiredNormal.y * cosT * width + binormal.y * sinT * thickness;
            const vz = p.z + desiredNormal.z * cosT * width + binormal.z * sinT * thickness;

            positions.push(vx, vy, vz);
            colors.push(_color.r, _color.g, _color.b);
          }
        }

        const ringStride = radialSegs + 1;
        for (let s = 0; s < totalSamples; s++) {
          for (let k = 0; k < radialSegs; k++) {
            const a = baseVertOffset + s * ringStride + k;
            const b = baseVertOffset + (s + 1) * ringStride + k;
            const c = baseVertOffset + (s + 1) * ringStride + (k + 1);
            const d = baseVertOffset + s * ringStride + (k + 1);
            indices.push(a, b, d, b, c, d);
          }
        }
      }
    }

    if (positions.length === 0) return null;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  /**
   * Instanced Ball-and-Stick / Licorice representation (supports double bonds & ligand emphasis)
   */
  private buildSticksAndBalls(
    model: MolecularModel,
    selectedSet?: Set<number>,
    subsetFilter?: Set<number>
  ): THREE.Group | null {
    const isLigand = model.kind === 'ligand' || model.kind === 'pose';
    const atomIndices: number[] = [];
    for (let i = 0; i < model.atoms.length; i++) {
      if (!subsetFilter || subsetFilter.has(i)) atomIndices.push(i);
    }
    if (atomIndices.length === 0) return null;

    const group = new THREE.Group();
    const atomRadius = isLigand ? 0.34 : 0.24;
    const bondRadius = isLigand ? 0.16 : 0.12;

    const atomMat = this.createMolecularMaterial({
      roughness: isLigand ? 0.25 : 0.35,
      metalness: isLigand ? 0.14 : 0.06,
    });
    const atomMesh = new THREE.InstancedMesh(this.unitSphereGeo, atomMat, atomIndices.length);
    atomMesh.frustumCulled = false;

    for (let k = 0; k < atomIndices.length; k++) {
      const idx = atomIndices[k];
      const a = model.atoms[idx];
      const rScale = atomRadius * (a.element === 'H' ? 0.65 : a.element === 'S' || a.element === 'P' ? 1.2 : 1.0);
      _v1.set(a.x, a.y, a.z);
      _scale.setScalar(rScale);
      _quat.identity();
      _mat4.compose(_v1, _quat, _scale);
      atomMesh.setMatrixAt(k, _mat4);

      const hex = this.resolveAtomColor(model, a, selectedSet);
      _color.set(hex);
      atomMesh.setColorAt(k, _color);
    }
    atomMesh.instanceMatrix.needsUpdate = true;
    if (atomMesh.instanceColor) atomMesh.instanceColor.needsUpdate = true;
    group.add(atomMesh);

    // Filter bonds whose endpoints are both included
    const halfBonds: Array<{
      start: THREE.Vector3;
      end: THREE.Vector3;
      color: string;
      radius: number;
    }> = [];

    for (const bond of model.bonds) {
      if (subsetFilter && (!subsetFilter.has(bond.a) || !subsetFilter.has(bond.b))) continue;
      const a = model.atoms[bond.a];
      const b = model.atoms[bond.b];
      if (!a || !b) continue;

      const pA = new THREE.Vector3(a.x, a.y, a.z);
      const pB = new THREE.Vector3(b.x, b.y, b.z);
      const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
      const colA = this.resolveAtomColor(model, a, selectedSet);
      const colB = this.resolveAtomColor(model, b, selectedSet);

      if (bond.order >= 2 && isLigand) {
        const dir = new THREE.Vector3().subVectors(pB, pA).normalize();
        const perp = new THREE.Vector3(0, 1, 0).cross(dir);
        if (perp.lengthSq() < 0.01) perp.set(1, 0, 0).cross(dir);
        perp.normalize().multiplyScalar(0.11);

        halfBonds.push(
          { start: pA.clone().add(perp), end: mid.clone().add(perp), color: colA, radius: bondRadius * 0.65 },
          { start: mid.clone().add(perp), end: pB.clone().add(perp), color: colB, radius: bondRadius * 0.65 },
          { start: pA.clone().sub(perp), end: mid.clone().sub(perp), color: colA, radius: bondRadius * 0.65 },
          { start: mid.clone().sub(perp), end: pB.clone().sub(perp), color: colB, radius: bondRadius * 0.65 }
        );
      } else {
        halfBonds.push(
          { start: pA, end: mid, color: colA, radius: bondRadius },
          { start: mid, end: pB, color: colB, radius: bondRadius }
        );
      }
    }

    if (halfBonds.length > 0) {
      const bondMat = this.createMolecularMaterial({
        roughness: 0.35,
        metalness: 0.1,
      });
      const bondMesh = new THREE.InstancedMesh(this.unitCylinderGeo, bondMat, halfBonds.length);
      bondMesh.frustumCulled = false;

      for (let i = 0; i < halfBonds.length; i++) {
        const hb = halfBonds[i];
        _v2.subVectors(hb.end, hb.start);
        const len = _v2.length();
        if (len < 0.001) continue;
        _v1.addVectors(hb.start, hb.end).multiplyScalar(0.5);
        _v3.copy(_v2).divideScalar(len);
        _quat.setFromUnitVectors(_up, _v3);
        _scale.set(hb.radius, len, hb.radius);
        _mat4.compose(_v1, _quat, _scale);
        bondMesh.setMatrixAt(i, _mat4);
        _color.set(hb.color);
        bondMesh.setColorAt(i, _color);
      }
      bondMesh.instanceMatrix.needsUpdate = true;
      if (bondMesh.instanceColor) bondMesh.instanceColor.needsUpdate = true;
      group.add(bondMesh);
    }

    return group;
  }

  /**
   * Instanced van der Waals space-filling spheres
   */
  private buildVdwSpheres(
    model: MolecularModel,
    selectedSet?: Set<number>
  ): THREE.InstancedMesh | null {
    if (model.atoms.length === 0) return null;
    const mat = this.createMolecularMaterial({
      roughness: 0.36,
      metalness: 0.06,
    });
    const mesh = new THREE.InstancedMesh(this.unitSphereGeo, mat, model.atoms.length);
    mesh.frustumCulled = false;

    for (let i = 0; i < model.atoms.length; i++) {
      const a = model.atoms[i];
      const r = getElementRadius(a.element) * 0.92;
      _v1.set(a.x, a.y, a.z);
      _scale.setScalar(r);
      _quat.identity();
      _mat4.compose(_v1, _quat, _scale);
      mesh.setMatrixAt(i, _mat4);
      _color.set(this.resolveAtomColor(model, a, selectedSet));
      mesh.setColorAt(i, _color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  /**
   * Render Hydrogen Bond dashed pseudobonds & Steric Clash overlap markers
   */
  public syncInteractions(
    hbonds: HydrogenBond[],
    clashes: StericClash[],
    showHbonds: boolean,
    showClashes: boolean
  ) {
    this.disposeGroup(this.interactionsGroup);

    if (showHbonds && hbonds.length > 0) {
      const dashes: Array<{ pos: THREE.Vector3; dir: THREE.Vector3; len: number; color: number }> = [];
      for (const hb of hbonds) {
        const pA = new THREE.Vector3(hb.atomA.x, hb.atomA.y, hb.atomA.z);
        const pB = new THREE.Vector3(hb.atomB.x, hb.atomB.y, hb.atomB.z);
        const totalVec = new THREE.Vector3().subVectors(pB, pA);
        const totalLen = totalVec.length();
        if (totalLen < 0.1) continue;
        const dir = totalVec.clone().divideScalar(totalLen);
        const numDashes = Math.max(4, Math.floor(totalLen / 0.45));
        const dashLen = (totalLen / numDashes) * 0.55;
        const col = hb.type === 'salt-bridge' ? 0xf59e0b : 0x38bdf8;

        for (let d = 0; d < numDashes; d++) {
          const t = (d + 0.5) / numDashes;
          const pos = new THREE.Vector3().lerpVectors(pA, pB, t);
          dashes.push({ pos, dir, len: dashLen, color: col });
        }
      }

      if (dashes.length > 0) {
        const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const mesh = new THREE.InstancedMesh(this.unitCylinderGeo, mat, dashes.length);
        mesh.frustumCulled = false;
        for (let i = 0; i < dashes.length; i++) {
          const d = dashes[i];
          _quat.setFromUnitVectors(_up, d.dir);
          _scale.set(0.055, d.len, 0.055);
          _mat4.compose(d.pos, _quat, _scale);
          mesh.setMatrixAt(i, _mat4);
          _color.setHex(d.color);
          mesh.setColorAt(i, _color);
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        this.interactionsGroup.add(mesh);
      }
    }

    if (showClashes && clashes.length > 0) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.72,
        wireframe: true,
      });
      const mesh = new THREE.InstancedMesh(this.unitSphereGeo, mat, clashes.length);
      mesh.frustumCulled = false;
      for (let i = 0; i < clashes.length; i++) {
        const c = clashes[i];
        _v1.set(
          (c.atomA.x + c.atomB.x) * 0.5,
          (c.atomA.y + c.atomB.y) * 0.5,
          (c.atomA.z + c.atomB.z) * 0.5
        );
        _scale.setScalar(0.42 + Math.min(0.45, c.overlap * 0.5));
        _quat.identity();
        _mat4.compose(_v1, _quat, _scale);
        mesh.setMatrixAt(i, _mat4);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.interactionsGroup.add(mesh);
    }

    this.requestRender();
  }

  /**
   * Render interactive 3D Docking Search Box Gizmo (Section 6.2)
   */
  public syncDockingBox(box: DockingBox) {
    this.disposeGroup(this.dockingBoxGroup);
    if (!box.visible) {
      this.requestRender();
      return;
    }

    const [cx, cy, cz] = box.center;
    const [sx, sy, sz] = box.size;
    const boxGeo = new THREE.BoxGeometry(sx, sy, sz);

    // Translucent volume fill
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const fillMesh = new THREE.Mesh(boxGeo, fillMat);
    fillMesh.position.set(cx, cy, cz);
    fillMesh.renderOrder = 4;
    this.dockingBoxGroup.add(fillMesh);

    // Crisp outer edges
    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    const edgesMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.85,
    });
    const edges = new THREE.LineSegments(edgesGeo, edgesMat);
    edges.position.set(cx, cy, cz);
    this.dockingBoxGroup.add(edges);

    // 8 glowing corner node handles
    const cornerMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const corners = new THREE.InstancedMesh(this.unitSphereGeo, cornerMat, 8);
    let idx = 0;
    for (const dx of [-0.5, 0.5]) {
      for (const dy of [-0.5, 0.5]) {
        for (const dz of [-0.5, 0.5]) {
          _v1.set(cx + dx * sx, cy + dy * sy, cz + dz * sz);
          _scale.setScalar(0.32);
          _quat.identity();
          _mat4.compose(_v1, _quat, _scale);
          corners.setMatrixAt(idx++, _mat4);
        }
      }
    }
    corners.instanceMatrix.needsUpdate = true;
    this.dockingBoxGroup.add(corners);

    this.requestRender();
  }

  public setLabels(labels: AtomLabel[]) {
    this.currentLabels = labels;
    this.projectLabels();
  }

  private projectLabels() {
    if (!this.callbacks.onLabelsProjected) return;
    if (this.currentLabels.length === 0) {
      this.callbacks.onLabelsProjected([]);
      return;
    }
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const out: ProjectedLabel[] = this.currentLabels.map((lbl) => {
      _v1.set(lbl.position[0], lbl.position[1], lbl.position[2]);
      _v1.project(this.camera);
      const visible = _v1.z >= -1 && _v1.z <= 1;
      return {
        id: lbl.id,
        text: lbl.text,
        x: ((_v1.x + 1) / 2) * width,
        y: ((-_v1.y + 1) / 2) * height,
        visible,
      };
    });
    this.callbacks.onLabelsProjected(out);
  }

  /**
   * Smoothly animate camera to frame a bounding center & radius
   */
  public focusOnPoints(points: Array<[number, number, number]>, instant = false) {
    if (points.length === 0) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of points) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    cx /= points.length;
    cy /= points.length;
    cz /= points.length;

    let maxR = 4.5;
    for (const p of points) {
      const d = Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz);
      if (d > maxR) maxR = d;
    }

    const dist = Math.max(12, Math.min(95, maxR * 2.45));
    const currentDir = new THREE.Vector3()
      .subVectors(this.camera.position, this.controls.target)
      .normalize();
    if (currentDir.lengthSq() < 0.01) currentDir.set(0, 0.15, 1).normalize();

    this.camTargetLook.set(cx, cy, cz);
    this.camTargetPos.copy(this.camTargetLook).addScaledVector(currentDir, dist);

    if (instant || this.isSoftwareGl) {
      this.camera.position.copy(this.camTargetPos);
      this.controls.target.copy(this.camTargetLook);
      this.camAnimActive = false;
    } else {
      this.camAnimActive = true;
      this.lastAnimTime = performance.now();
    }
    this.requestRender();
  }

  public resetView() {
    this.camTargetLook.set(0, 0, 0);
    this.camTargetPos.set(0, 6, 44);
    if (this.isSoftwareGl) {
      this.camera.position.copy(this.camTargetPos);
      this.controls.target.copy(this.camTargetLook);
      this.camAnimActive = false;
    } else {
      this.camAnimActive = true;
      this.lastAnimTime = performance.now();
    }
    this.requestRender();
  }

  public captureSnapshot(): string {
    // Render immediately before reading drawing buffer
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  private pickAtomAtEvent(e: PointerEvent | MouseEvent): PickEntry | null {
    if (!this.pickMesh || this.pickEntries.length === 0) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.pickMesh, false);
    if (hits.length > 0 && hits[0].instanceId !== undefined) {
      return this.pickEntries[hits[0].instanceId] ?? null;
    }
    return null;
  }

  private handlePointerMove = (e: PointerEvent) => {
    const now = performance.now();
    if (now - this.lastHoverTime < 40) return;
    this.lastHoverTime = now;

    const entry = this.pickAtomAtEvent(e);
    if (entry) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.renderer.domElement.style.cursor = 'crosshair';
      this.callbacks.onHoverAtom?.({
        modelId: entry.modelId,
        modelName: entry.modelName,
        atom: entry.atom,
        screenX: e.clientX - rect.left,
        screenY: e.clientY - rect.top,
      });
    } else {
      this.renderer.domElement.style.cursor = 'grab';
      this.callbacks.onHoverAtom?.(null);
    }
  };

  private handlePointerLeave = () => {
    this.callbacks.onHoverAtom?.(null);
  };

  private handlePointerDown = (e: PointerEvent) => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private handlePointerUp = (e: PointerEvent) => {
    const moved = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y
    );
    if (moved > 5) return; // Ignore orbit/pan drags

    if (e.button === 0) {
      const entry = this.pickAtomAtEvent(e);
      if (entry) {
        this.callbacks.onSelectAtom?.(entry.modelId, entry.atom, e.shiftKey);
      }
    }
  };

  private handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const entry = this.pickAtomAtEvent(e);
    if (entry) {
      const a = entry.atom;
      const currentOffset = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
      const clampedLen = Math.min(currentOffset.length(), 24);
      currentOffset.normalize().multiplyScalar(clampedLen);

      this.camTargetLook.set(a.x, a.y, a.z);
      this.camTargetPos.copy(this.camTargetLook).add(currentOffset);
      if (this.isSoftwareGl) {
        this.controls.target.copy(this.camTargetLook);
        this.camera.position.copy(this.camTargetPos);
      } else {
        this.camAnimActive = true;
        this.lastAnimTime = performance.now();
      }
      this.callbacks.onPivotChanged?.(
        [a.x, a.y, a.z],
        `${entry.modelId}/${a.chain}:${a.resName} ${a.resSeq}@${a.name}`
      );
      this.requestRender();
    }
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('pointerleave', this.handlePointerLeave);
    dom.removeEventListener('contextmenu', this.handleContextMenu);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.disposeGroup(this.modelsGroup);
    this.disposeGroup(this.interactionsGroup);
    this.disposeGroup(this.dockingBoxGroup);
    this.disposeGroup(this.approachPathGroup);
    this.disposeGroup(this.pickingGroup);

    this.unitSphereGeo.dispose();
    this.unitCylinderGeo.dispose();
    this.pickSphereGeo.dispose();
    this.envTexture?.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (dom.parentElement) dom.parentElement.removeChild(dom);
  }
}
