import { Points, Scene, ShaderMaterial, type Object3D, type Plane } from 'three';

/**
 * A low-resolution depth pass for visible scan chunks. Reuse their geometry and vertex
 * shader, so quantisation, masks, class filters, cleanup boxes and point sizes match the scan.
 * Never move a chunk out of its original scene, including the offscreen EDL scene.
 */
export class ScanDepth {
  readonly scene = new Scene();
  private readonly materials = new Map<ShaderMaterial, ShaderMaterial>();
  private readonly proxies = new WeakMap<Object3D, Points>();

  constructor(
    private readonly fragmentShader: string,
    private readonly planes: Plane[],
  ) {}

  prepare(source: Scene, scale: number, far: number): void {
    const seen = new Set<ShaderMaterial>();
    const collect = (o: Object3D) => {
      // CloudManager tags each loaded chunk. Exclude markers, helper points and pins.
      if (!(o instanceof Points) || o.userData.chunk === undefined || !o.userData.layerId) return;
      const mat: unknown = o.material;
      if (!(mat instanceof ShaderMaterial) || !mat.visible || !mat.depthWrite) return;
      const size: unknown = mat.uniforms.uScale?.value;
      if (typeof size !== 'number' || !mat.uniforms.uPxPerM) return;
      seen.add(mat);
      let depth = this.materials.get(mat);
      if (!depth) {
        depth = new ShaderMaterial({
          vertexShader: mat.vertexShader,
          fragmentShader: this.fragmentShader,
          defines: { ...mat.defines, SCAN_DEPTH: 1 },
          uniforms: { ...mat.uniforms, uScale: { value: 1 }, uFar: { value: far } },
          clipping: true,
          clippingPlanes: this.planes,
        });
        this.materials.set(mat, depth);
      }
      if (depth.uniforms.uFar) depth.uniforms.uFar.value = far;
      if (depth.uniforms.uScale) depth.uniforms.uScale.value = size * scale;
      let proxy = this.proxies.get(o);
      if (!proxy) {
        proxy = new Points(o.geometry, depth);
        proxy.matrixAutoUpdate = false;
        this.proxies.set(o, proxy);
      }
      proxy.material = depth;
      proxy.layers.mask = o.layers.mask;
      o.updateWorldMatrix(true, false);
      proxy.matrix.copy(o.matrixWorld);
      this.scene.add(proxy);
    };
    source.traverseVisible((o) => {
      collect(o);
      const offscreen: unknown = o.userData.offscreen;
      if (Array.isArray(offscreen))
        for (const pass of offscreen) if (pass instanceof Scene) pass.traverseVisible(collect);
    });
    for (const [source, depth] of this.materials) {
      if (seen.has(source)) continue;
      depth.dispose();
      this.materials.delete(source);
    }
  }

  dispose(): void {
    this.scene.clear();
    for (const depth of this.materials.values()) depth.dispose();
    this.materials.clear();
  }
}
