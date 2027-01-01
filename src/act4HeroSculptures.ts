import * as THREE from 'three';

/**
 * High-definition 3D volumetric hero sculptures, Fresnel rim-glow shells,
 * and luminous anatomical outline ribbons (CatmullRomCurve3 + TubeGeometry +
 * ExtrudeGeometry + EdgesGeometry) for Act 4's 11-cut 3D drone show.
 *
 * These meshes materialize smoothly as the LED drone swarm locks into formation
 * (uMorph 0.62 -> 1.0), giving every hero character (Mountain Goat, Humpback Whale,
 * extruded 3D "2027" monument, and glowing cliff ridges) unmistakable 360-degree
 * silhouette readability, crisp glowing outlines, and living animation.
 */

const FRESNEL_HERO_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uSwimAmp;
  uniform float uBreathAmp;
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vec3 pos = position;
    // Living swim undulation for the humpback whale
    if (uSwimAmp > 0.001) {
      float wave = sin(uTime * 1.9 - pos.x * 0.65) * uSwimAmp;
      pos.y += wave * (0.35 + abs(pos.x) * 0.22);
      pos.z += cos(uTime * 1.4 - pos.x * 0.5) * uSwimAmp * 0.45;
    }
    // Subtle breathing pulse for the mountain goat
    if (uBreathAmp > 0.001) {
      float br = 1.0 + sin(uTime * 2.1) * uBreathAmp;
      pos.y *= br;
      pos.z *= br;
    }
    vLocalPos = pos;
    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRESNEL_HERO_FRAG = /* glsl */ `
  uniform vec3 uCoreColor;
  uniform vec3 uRimColor;
  uniform vec3 uAccentColor;
  uniform float uOpacity;
  uniform float uRimPower;
  uniform float uGridScale;
  uniform float uTime;
  uniform float uBeat;

  varying vec3 vWorldNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(vViewDir);
    float ndotv = abs(dot(N, V));
    // Subtle 3D directional lighting (key from upper-front-right) for chiaroscuro volume
    vec3 L = normalize(vec3(0.35, 0.72, 0.60));
    float ndotl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
    // Whisper-fine Fresnel rim only at grazing silhouette angles
    float fresnel = pow(clamp(1.0 - ndotv, 0.0, 1.0), uRimPower);
    float scan = 0.94 + 0.06 * sin(vLocalPos.y * 2.2 - uTime * 1.8) + uBeat * 0.08;

    vec3 shadedCore = uCoreColor * (0.38 + ndotl * 0.62);
    vec3 col = mix(shadedCore, uRimColor, fresnel * 0.65);
    col += uAccentColor * fresnel * fresnel * 0.22;
    col *= scan;

    // Dark translucent occlusion core inside + gentle rim edge so front LED dots pop with high contrast
    float alpha = uOpacity * clamp(0.45 + fresnel * 0.55, 0.0, 1.0);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

interface AnimatedUniformEntry {
  uniforms: Record<string, { value: unknown }>;
  baseOpacity: number;
}

interface BasicOpacityEntry {
  mat: THREE.Material & { opacity: number };
  baseOpacity: number;
}

interface AnimatedGroupEntry {
  group: THREE.Group;
  kind: 'goat' | 'whale' | 'digits2027' | 'cliff';
  baseX?: number;
  baseY: number;
  baseRotZ: number;
  baseScaleY?: number;
  motion?: 'breathe' | 'crouch' | 'land';
  wingL?: THREE.Group;
  wingR?: THREE.Group;
  headGroup?: THREE.Group;
  baseHeadRotZ?: number;
  nuzzle?: boolean;
  wingSpan?: number;
  pectoralL?: THREE.Group;
  pectoralR?: THREE.Group;
}

export class Act4HeroSculptureLayer {
  public readonly root = new THREE.Group();
  private isWebGpu: boolean;
  private isMobile: boolean;
  private webgpuMod?: typeof import('three/webgpu');
  private tslMod?: typeof import('three/tsl');
  private ownedGeoms: THREE.BufferGeometry[] = [];
  private ownedMats: THREE.Material[] = [];
  private shaderEntries: AnimatedUniformEntry[] = [];
  private basicEntries: BasicOpacityEntry[] = [];
  private animGroups: AnimatedGroupEntry[] = [];
  private currentScene = -1;

  constructor(
    isWebGpu: boolean,
    isMobile = false,
    webgpuMod?: typeof import('three/webgpu'),
    tslMod?: typeof import('three/tsl')
  ) {
    this.isWebGpu = isWebGpu;
    this.isMobile = isMobile;
    this.webgpuMod = webgpuMod;
    this.tslMod = tslMod;
    this.root.renderOrder = 8;
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeoms.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMats.push(m);
    return m;
  }

  private makeFresnelMaterial(opts: {
    coreHex: number;
    rimHex: number;
    accentHex: number;
    opacity: number;
    rimPower?: number;
    gridScale?: number;
    swimAmp?: number;
    breathAmp?: number;
    additive?: boolean;
  }): THREE.Material {
    if (this.isWebGpu) {
      if (this.webgpuMod && this.tslMod) {
        const {
          abs,
          clamp,
          cos,
          dot,
          float,
          mix,
          normalWorld,
          positionLocal,
          positionViewDirection,
          pow,
          sin,
          uniform,
          vec3,
        } = this.tslMod;

        const uTime = uniform(0.0);
        const uBeat = uniform(0.0);
        const uOpacity = uniform(opts.opacity);
        const uSwimAmp = uniform(opts.swimAmp ?? 0.0);
        const uBreathAmp = uniform(opts.breathAmp ?? 0.0);
        const coreCol = new THREE.Color(opts.coreHex);
        const rimCol = new THREE.Color(opts.rimHex);
        const accentCol = new THREE.Color(opts.accentHex);

        const mat = this.trackMat(
          new this.webgpuMod.MeshBasicNodeMaterial({
            transparent: true,
            depthWrite: false,
            blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
            side: THREE.DoubleSide,
          })
        );
        mat.fog = false;

        // Match FRESNEL_HERO_VERT whale swim undulation & goat breathing pulse using immutable TSL nodes
        const px = positionLocal.x;
        const baseY = positionLocal.y;
        const baseZ = positionLocal.z;
        const wave = sin(uTime.mul(1.9).sub(px.mul(0.65))).mul(uSwimAmp);
        const br = float(1.0).add(sin(uTime.mul(2.1)).mul(uBreathAmp));
        const py = baseY.add(wave.mul(float(0.35).add(abs(px).mul(0.22)))).mul(br);
        const pz = baseZ.add(cos(uTime.mul(1.4).sub(px.mul(0.5))).mul(uSwimAmp).mul(0.45)).mul(br);
        mat.positionNode = vec3(px, py, pz);

        // Match FRESNEL_HERO_FRAG directional chiaroscuro + Fresnel rim + scanline pulse
        const N = normalWorld.normalize();
        const V = positionViewDirection.normalize();
        const ndotv = abs(dot(N, V));
        const L = vec3(0.35, 0.72, 0.60).normalize();
        const ndotl = clamp(dot(N, L).mul(0.5).add(0.5), 0.0, 1.0);
        const fresnel = pow(clamp(float(1.0).sub(ndotv), 0.0, 1.0), float(opts.rimPower ?? 2.0));
        const scan = float(0.94).add(sin(py.mul(2.2).sub(uTime.mul(1.8))).mul(0.06)).add(uBeat.mul(0.08));

        const uCore = vec3(coreCol.r, coreCol.g, coreCol.b);
        const uRim = vec3(rimCol.r, rimCol.g, rimCol.b);
        const uAccent = vec3(accentCol.r, accentCol.g, accentCol.b);
        const shadedCore = uCore.mul(float(0.38).add(ndotl.mul(0.62)));
        const col = mix(shadedCore, uRim, fresnel.mul(0.65))
          .add(uAccent.mul(fresnel).mul(fresnel).mul(0.22))
          .mul(scan);

        mat.colorNode = col;
        mat.opacityNode = uOpacity.mul(clamp(float(0.45).add(fresnel.mul(0.55)), 0.0, 1.0));

        this.shaderEntries.push({
          uniforms: {
            uTime: uTime as unknown as { value: unknown },
            uBeat: uBeat as unknown as { value: unknown },
            uOpacity: uOpacity as unknown as { value: unknown },
          },
          baseOpacity: opts.opacity,
        });
        return mat;
      }

      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(opts.coreHex),
          emissive: new THREE.Color(opts.rimHex),
          emissiveIntensity: 1.15,
          roughness: 0.4,
          metalness: 0.15,
          transparent: true,
          opacity: opts.opacity,
          depthWrite: false,
          blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
          side: THREE.DoubleSide,
        })
      );
      this.basicEntries.push({ mat, baseOpacity: opts.opacity });
      return mat;
    }

    const uniforms: Record<string, { value: unknown }> = {
      uCoreColor: { value: new THREE.Color(opts.coreHex) },
      uRimColor: { value: new THREE.Color(opts.rimHex) },
      uAccentColor: { value: new THREE.Color(opts.accentHex) },
      uOpacity: { value: opts.opacity },
      uRimPower: { value: opts.rimPower ?? 2.0 },
      uGridScale: { value: opts.gridScale ?? 4.8 },
      uTime: { value: 0 },
      uBeat: { value: 0 },
      uSwimAmp: { value: opts.swimAmp ?? 0 },
      uBreathAmp: { value: opts.breathAmp ?? 0 },
    };
    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: FRESNEL_HERO_VERT,
        fragmentShader: FRESNEL_HERO_FRAG,
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        side: THREE.DoubleSide,
      })
    );
    this.shaderEntries.push({ uniforms, baseOpacity: opts.opacity });
    return mat;
  }

  private makeOutlineMat(colorHex: number, opacity: number, additive = true): THREE.MeshBasicMaterial {
    const mat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      })
    );
    this.basicEntries.push({ mat, baseOpacity: opacity });
    return mat;
  }

  private makeLineMat(colorHex: number, opacity: number): THREE.LineBasicMaterial {
    const mat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.basicEntries.push({ mat, baseOpacity: opacity });
    return mat;
  }

  private addTubeCurve(
    parent: THREE.Object3D,
    pts: THREE.Vector3[],
    radius: number,
    mat: THREE.Material,
    tubularSegments = 28,
    radialSegments = 8
  ): void {
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = this.trackGeo(new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 9;
    parent.add(mesh);
  }

  private buildGoatSculpture(opts: {
    cx: number;
    cy: number;
    cz: number;
    scale: number;
    facing?: 1 | -1;
    pose?: 'stand' | 'climb' | 'leap' | 'gaze' | 'lookup' | 'land' | 'nuzzle';
    wings?: number;
    motion?: 'breathe' | 'crouch' | 'land';
  }): void {
    const { cx, cy, cz, scale, facing = 1, pose = 'stand', wings = 0, motion } = opts;
    const outer = new THREE.Group();
    const yLift = 2.15;
    outer.position.set(cx, cy + yLift, cz);
    outer.scale.set(scale * facing, scale, scale);

    const g = new THREE.Group();
    const basePitch =
      pose === 'climb'
        ? 0.24
        : pose === 'leap'
        ? 0.34
        : pose === 'lookup'
        ? 0.04
        : pose === 'gaze'
        ? 0.20
        : pose === 'land'
        ? -0.24
        : pose === 'nuzzle'
        ? -0.08
        : 0.04;
    g.rotation.z = basePitch;
    outer.add(g);

    const bodyMat = this.makeFresnelMaterial({
      coreHex: 0x0e1424,
      rimHex: 0xd8e4f5,
      accentHex: 0xffe4a8,
      opacity: 0.34,
      rimPower: 2.85,
      gridScale: 5.4,
      breathAmp: 0.018,
    });
    const hornMat = this.makeFresnelMaterial({
      coreHex: 0x7c3e06,
      rimHex: 0xffd268,
      accentHex: 0xffaa24,
      opacity: 0.62,
      rimPower: 2.0,
      gridScale: 6.5,
      additive: false,
    });
    const spineMat = this.makeOutlineMat(0xffe6b0, 0.20, true);
    const eyeMat = this.makeOutlineMat(0xffe8b5, 0.68, true);
    const hoofMat = this.makeOutlineMat(0xffc954, 0.55, true);

    const spSeg = this.isMobile ? 12 : 20;
    const spRing = this.isMobile ? 8 : 14;
    // Sculpted 3D anatomical torso (chest + barrel + rump)
    const chestGeo = this.trackGeo(new THREE.SphereGeometry(0.56, spSeg, spRing));
    chestGeo.scale(1.12, 0.96, 0.76);
    const chest = new THREE.Mesh(chestGeo, bodyMat);
    chest.position.set(0.32, 0.38, 0);
    g.add(chest);

    const midGeo = this.trackGeo(new THREE.CapsuleGeometry(0.42, 0.78, 8, 16));
    midGeo.rotateZ(Math.PI * 0.5);
    midGeo.scale(1.0, 1.05, 0.84);
    const mid = new THREE.Mesh(midGeo, bodyMat);
    mid.position.set(-0.22, 0.34, 0);
    g.add(mid);

    const rumpGeo = this.trackGeo(new THREE.SphereGeometry(0.48, 18, 12));
    rumpGeo.scale(1.08, 0.98, 0.82);
    const rump = new THREE.Mesh(rumpGeo, bodyMat);
    rump.position.set(-0.78, 0.28, 0);
    g.add(rump);

    // Muscular arched neck & head pivot matching addMountainGoat3D 1:1
    const neckLiftX =
      pose === 'lookup' ? -0.06 : pose === 'gaze' ? -0.14 : pose === 'nuzzle' ? 0.22 : pose === 'land' ? 0.10 : 0;
    const neckLiftY =
      pose === 'lookup' ? 0.20 : pose === 'gaze' ? 0.34 : pose === 'nuzzle' ? -1.56 : pose === 'land' ? -0.08 : 0;
    const baseHeadRotZ =
      pose === 'lookup' ? 0.70 : pose === 'gaze' ? 0.32 : pose === 'nuzzle' ? -0.92 : pose === 'land' ? -0.12 : 0;
    const headPivotX = 0.84 + neckLiftX;
    const headPivotY = 1.26 + neckLiftY;
    this.addTubeCurve(
      g,
      [
        new THREE.Vector3(0.42, 0.52, 0),
        new THREE.Vector3(0.66 + neckLiftX * 0.5, 0.92 + neckLiftY * 0.5, 0),
        new THREE.Vector3(headPivotX, headPivotY, 0),
      ],
      0.27,
      bodyMat,
      16,
      12
    );

    const headGroup = new THREE.Group();
    headGroup.position.set(headPivotX, headPivotY, 0);
    headGroup.rotation.z = baseHeadRotZ;
    g.add(headGroup);

    // Chiseled head & tapered snout (local to headPivot)
    const headGeo = this.trackGeo(new THREE.SphereGeometry(0.25, 16, 12));
    headGeo.scale(1.22, 0.92, 0.78);
    const head = new THREE.Mesh(headGeo, bodyMat);
    head.position.set(1.04 - 0.84, 1.38 - 1.26, 0);
    headGroup.add(head);

    const snoutGeo = this.trackGeo(new THREE.ConeGeometry(0.16, 0.48, 12));
    snoutGeo.rotateZ(-Math.PI * 0.62);
    const snout = new THREE.Mesh(snoutGeo, bodyMat);
    snout.position.set(1.32 - 0.84, 1.24 - 1.26, 0);
    headGroup.add(snout);

    // Flowing mountain-goat beard outline
    this.addTubeCurve(
      headGroup,
      [
        new THREE.Vector3(1.18 - 0.84, 1.16 - 1.26, 0),
        new THREE.Vector3(1.22 - 0.84, 0.90 - 1.26, 0),
        new THREE.Vector3(1.12 - 0.84, 0.68 - 1.26, 0),
      ],
      0.045,
      spineMat,
      12,
      6
    );

    // Twin pointed ears + calm warm-gold glowing eyes (no red tint)
    for (const side of [-1, 1]) {
      this.addTubeCurve(
        headGroup,
        [
          new THREE.Vector3(0.88 - 0.84, 1.50 - 1.26, side * 0.16),
          new THREE.Vector3(0.68 - 0.84, 1.72 - 1.26, side * 0.30),
        ],
        0.045,
        bodyMat,
        8,
        6
      );
      const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.036, 10, 8));
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(1.12 - 0.84, 1.44 - 1.26, side * 0.18);
      headGroup.add(eye);
    }

    // Iconic twin sweeping ribbed golden horns!
    for (const side of [-1, 1]) {
      this.addTubeCurve(
        headGroup,
        [
          new THREE.Vector3(0.92 - 0.84, 1.56 - 1.26, side * 0.12),
          new THREE.Vector3(0.80 - 0.84, 2.02 - 1.26, side * 0.22),
          new THREE.Vector3(0.54 - 0.84, 2.38 - 1.26, side * 0.30),
          new THREE.Vector3(0.18 - 0.84, 2.52 - 1.26, side * 0.36),
          new THREE.Vector3(-0.18 - 0.84, 2.40 - 1.26, side * 0.38),
          new THREE.Vector3(-0.40 - 0.84, 2.20 - 1.26, side * 0.34),
        ],
        0.072,
        hornMat,
        28,
        10
      );
    }

    // Luminous dorsal spine crest outline (makes silhouette pop from all angles)
    this.addTubeCurve(
      g,
      [
        new THREE.Vector3(-1.26, 0.56, 0),
        new THREE.Vector3(-0.74, 0.78, 0),
        new THREE.Vector3(-0.10, 0.84, 0),
        new THREE.Vector3(0.46, 0.94, 0),
        new THREE.Vector3(0.82, 1.32, 0),
        new THREE.Vector3(1.06, 1.56, 0),
      ],
      0.04,
      spineMat,
      24,
      8
    );

    // Tail
    this.addTubeCurve(
      g,
      [new THREE.Vector3(-1.18, 0.42, 0), new THREE.Vector3(-1.40, 0.64, 0), new THREE.Vector3(-1.44, 0.82, 0)],
      0.05,
      spineMat,
      10,
      6
    );

    // 4 Articulated 3D legs + golden hooves
    const legSpecs: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> =
      pose === 'leap'
        ? [
            [new THREE.Vector3(0.46, 0.26, 0.22), new THREE.Vector3(0.98, -0.06, 0.24), new THREE.Vector3(1.38, -0.44, 0.22)],
            [new THREE.Vector3(0.42, 0.24, -0.22), new THREE.Vector3(0.88, -0.18, -0.24), new THREE.Vector3(1.16, -0.68, -0.22)],
            [new THREE.Vector3(-0.82, 0.22, 0.22), new THREE.Vector3(-1.26, -0.34, 0.24), new THREE.Vector3(-1.62, -0.78, 0.22)],
            [new THREE.Vector3(-0.80, 0.22, -0.22), new THREE.Vector3(-1.14, -0.42, -0.24), new THREE.Vector3(-1.46, -0.92, -0.22)],
          ]
        : pose === 'land'
        ? [
            [new THREE.Vector3(0.48, 0.24, 0.22), new THREE.Vector3(0.66, -0.42, 0.22), new THREE.Vector3(0.82, -1.06, 0.20)],
            [new THREE.Vector3(0.42, 0.22, -0.22), new THREE.Vector3(0.56, -0.44, -0.22), new THREE.Vector3(0.68, -1.06, -0.20)],
            [new THREE.Vector3(-0.80, 0.28, 0.22), new THREE.Vector3(-1.18, -0.10, 0.22), new THREE.Vector3(-1.40, -0.52, 0.20)],
            [new THREE.Vector3(-0.78, 0.26, -0.22), new THREE.Vector3(-1.08, -0.16, -0.22), new THREE.Vector3(-1.26, -0.62, -0.20)],
          ]
        : pose === 'nuzzle'
        ? [
            [new THREE.Vector3(0.48, 0.24, 0.22), new THREE.Vector3(0.64, -0.40, 0.22), new THREE.Vector3(0.74, -1.08, 0.20)],
            [new THREE.Vector3(0.40, 0.22, -0.22), new THREE.Vector3(0.46, -0.42, -0.22), new THREE.Vector3(0.42, -1.10, -0.20)],
            [new THREE.Vector3(-0.76, 0.24, 0.22), new THREE.Vector3(-0.88, -0.46, 0.22), new THREE.Vector3(-0.74, -1.20, 0.20)],
            [new THREE.Vector3(-0.74, 0.24, -0.22), new THREE.Vector3(-0.96, -0.50, -0.22), new THREE.Vector3(-1.00, -1.22, -0.20)],
          ]
        : pose === 'lookup'
        ? [
            [new THREE.Vector3(0.46, 0.26, 0.22), new THREE.Vector3(0.56, -0.42, 0.22), new THREE.Vector3(0.68, -1.12, 0.20)],
            [new THREE.Vector3(0.40, 0.24, -0.22), new THREE.Vector3(0.40, -0.46, -0.22), new THREE.Vector3(0.32, -1.18, -0.20)],
            [new THREE.Vector3(-0.82, 0.22, 0.22), new THREE.Vector3(-0.96, -0.46, 0.22), new THREE.Vector3(-0.78, -1.16, 0.20)],
            [new THREE.Vector3(-0.78, 0.22, -0.22), new THREE.Vector3(-1.02, -0.50, -0.22), new THREE.Vector3(-1.06, -1.18, -0.20)],
          ]
        : pose === 'gaze'
        ? [
            [new THREE.Vector3(0.48, 0.28, 0.22), new THREE.Vector3(0.84, -0.14, 0.22), new THREE.Vector3(1.04, -0.68, 0.20)],
            [new THREE.Vector3(0.42, 0.26, -0.22), new THREE.Vector3(0.68, -0.28, -0.22), new THREE.Vector3(0.76, -0.92, -0.20)],
            [new THREE.Vector3(-0.82, 0.22, 0.22), new THREE.Vector3(-1.08, -0.36, 0.22), new THREE.Vector3(-0.98, -1.04, 0.20)],
            [new THREE.Vector3(-0.80, 0.22, -0.22), new THREE.Vector3(-1.14, -0.44, -0.22), new THREE.Vector3(-1.28, -1.12, -0.20)],
          ]
        : pose === 'climb'
        ? [
            [new THREE.Vector3(0.48, 0.28, 0.22), new THREE.Vector3(0.76, -0.24, 0.22), new THREE.Vector3(0.96, -0.82, 0.20)],
            [new THREE.Vector3(0.44, 0.26, -0.22), new THREE.Vector3(0.62, -0.38, -0.22), new THREE.Vector3(0.56, -1.04, -0.20)],
            [new THREE.Vector3(-0.82, 0.22, 0.22), new THREE.Vector3(-1.02, -0.40, 0.22), new THREE.Vector3(-0.88, -1.08, 0.20)],
            [new THREE.Vector3(-0.80, 0.22, -0.22), new THREE.Vector3(-1.06, -0.48, -0.22), new THREE.Vector3(-1.22, -1.16, 0.20)],
          ]
        : [
            [new THREE.Vector3(0.46, 0.26, 0.22), new THREE.Vector3(0.56, -0.42, 0.22), new THREE.Vector3(0.68, -1.12, 0.20)],
            [new THREE.Vector3(0.40, 0.24, -0.22), new THREE.Vector3(0.40, -0.46, -0.22), new THREE.Vector3(0.32, -1.18, -0.20)],
            [new THREE.Vector3(-0.82, 0.22, 0.22), new THREE.Vector3(-0.96, -0.46, 0.22), new THREE.Vector3(-0.78, -1.16, 0.20)],
            [new THREE.Vector3(-0.78, 0.22, -0.22), new THREE.Vector3(-1.02, -0.50, -0.22), new THREE.Vector3(-1.06, -1.18, -0.20)],
          ];

    for (const [hip, knee, hoof] of legSpecs) {
      this.addTubeCurve(g, [hip, knee, hoof], 0.088, bodyMat, 14, 8);
      const hGeo = this.trackGeo(new THREE.SphereGeometry(0.085, 10, 8));
      const hMesh = new THREE.Mesh(hGeo, hoofMat);
      hMesh.position.copy(hoof);
      g.add(hMesh);
    }

    // Hinged translucent Icarus wing spars rooted at shoulders for dynamic Cut 08 & 09 flapping
    let wingL: THREE.Group | undefined;
    let wingR: THREE.Group | undefined;
    if (wings > 0) {
      const wingRimMat = this.makeOutlineMat(0xffdd8c, 0.26, true);
      for (const side of [-1, 1]) {
        const isNear = side === 1;
        const depthMul = isNear ? 1.0 : 0.92;
        const xSweepShift = isNear ? -0.08 : 0.22;
        const pivot = new THREE.Group();
        pivot.position.set(0.28, 0.78, side * 0.34);
        const sparPts: THREE.Vector3[] = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          const sx = xSweepShift * t - Math.pow(t, 1.15) * 1.45 * wings + Math.sin(t * Math.PI * 0.85) * 0.28 * wings;
          const sy = Math.sin(t * Math.PI * 0.62) * 1.85 * wings + t * 0.62 * wings;
          const sz = side * (Math.pow(t, 0.9) * 2.55 * wings * depthMul);
          sparPts.push(new THREE.Vector3(sx, sy, sz));
        }
        this.addTubeCurve(pivot, sparPts, 0.055, wingRimMat, 18, 6);
        g.add(pivot);
        if (side === -1) wingL = pivot;
        else wingR = pivot;
      }
    }

    this.root.add(outer);
    this.animGroups.push({
      group: outer,
      kind: 'goat',
      baseX: cx,
      baseY: cy + yLift,
      baseRotZ: 0,
      baseScaleY: scale,
      motion,
      wingL,
      wingR,
      headGroup,
      baseHeadRotZ,
      nuzzle: pose === 'nuzzle',
      wingSpan: wings,
    });
  }

  private buildWhaleSculpture(opts: {
    cx: number;
    cy: number;
    cz: number;
    scale: number;
    angleDeg: number;
    facing?: 1 | -1;
  }): void {
    const { cx, cy, cz, scale, angleDeg, facing = 1 } = opts;
    // Outer scales X by facing AFTER inner rotates by angleDeg, matching addGalaxyWhale3D wp() 1:1
    const outer = new THREE.Group();
    const yLift = 2.15;
    outer.position.set(cx, cy + yLift, cz);
    outer.scale.set(scale * facing, scale, scale);

    const g = new THREE.Group();
    const rad = (angleDeg * Math.PI) / 180;
    g.rotation.z = rad;
    outer.add(g);

    const bodyMat = this.makeFresnelMaterial({
      coreHex: 0x041230,
      rimHex: 0x3ecfff,
      accentHex: 0x9ceeff,
      opacity: 0.36,
      rimPower: 2.75,
      gridScale: 3.8,
      swimAmp: 0.08,
    });
    const eyeMat = this.makeOutlineMat(0xcaf8ff, 0.92, true);

    // Custom lofted 3D humpback whale torso matching sampleHumpbackCrossSection() 1:1
    const slices = this.isMobile ? 22 : 36;
    const radial = this.isMobile ? 12 : 20;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let s = 0; s < slices; s++) {
      const u = s / (slices - 1);
      const x = 3.4 - u * 7.0;
      const yC =
        Math.sin(u * Math.PI * 1.12) * 0.56 -
        Math.pow(Math.max(0, u - 0.52), 1.5) * 0.92 +
        0.08 * Math.sin(u * Math.PI * 2.1);

      let halfW: number;
      let topH: number;
      let botH: number;
      if (u < 0.28) {
        const t = Math.max(0, Math.min(1, u / 0.28));
        const sm = Math.pow(Math.max(0, Math.sin(t * Math.PI * 0.5)), 0.72);
        halfW = 0.24 + sm * 0.86;
        topH = 0.14 + sm * 0.52;
        botH = 0.16 + sm * 0.74;
      } else if (u < 0.58) {
        const t = Math.max(0, Math.min(1, (u - 0.28) / 0.30));
        const e = t * t * (3 - 2 * t);
        halfW = 1.10 - e * 0.42;
        topH = 0.66 - e * 0.08;
        botH = 0.90 - e * 0.44;
      } else {
        const t = Math.max(0, Math.min(1, (u - 0.58) / 0.42));
        const taper = Math.pow(Math.max(0, 1 - t), 1.35);
        halfW = 0.10 + taper * 0.58;
        topH = 0.13 + taper * 0.45;
        botH = 0.12 + taper * 0.34;
        const bump = Math.exp(-Math.pow((u - 0.68) / 0.055, 2));
        topH += bump * 0.34;
      }

      for (let k = 0; k < radial; k++) {
        const a = (k / radial) * Math.PI * 2;
        const sa = Math.sin(a);
        const ry = sa >= 0 ? topH : botH;
        positions.push(x, yC + sa * ry, Math.cos(a) * halfW);
      }
    }
    for (let s = 0; s < slices - 1; s++) {
      for (let k = 0; k < radial; k++) {
        const kn = (k + 1) % radial;
        const a = s * radial + k;
        const b = s * radial + kn;
        const c = (s + 1) * radial + kn;
        const d = (s + 1) * radial + k;
        indices.push(a, b, c, a, c, d);
      }
    }
    const bodyGeo = this.trackGeo(new THREE.BufferGeometry());
    bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    bodyGeo.setIndex(indices);
    bodyGeo.computeVertexNormals();
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    g.add(bodyMesh);

    const tubSeg = this.isMobile ? 12 : 20;
    const radSeg = this.isMobile ? 6 : 10;
    // Long sweeping paddle pectoral flippers hinged at shoulder sockets for live swim sweep
    let pectoralL: THREE.Group | undefined;
    let pectoralR: THREE.Group | undefined;
    for (const side of [-1, 1]) {
      const fPivot = new THREE.Group();
      fPivot.position.set(1.45, -0.32, side * 0.76);
      const flipCurve = [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-0.90, -0.60, side * 0.89),
        new THREE.Vector3(-1.80, -1.13, side * 1.79),
        new THREE.Vector3(-2.97, -1.46, side * 2.75),
      ];
      this.addTubeCurve(fPivot, flipCurve, 0.16, bodyMat, tubSeg, radSeg);
      g.add(fPivot);
      if (side < 0) pectoralL = fPivot;
      else pectoralR = fPivot;
    }

    // Broad horizontal crescent tail flukes matching drone formation
    for (const side of [-1, 1]) {
      const flukeCurve = [
        new THREE.Vector3(-3.45, -0.32, 0),
        new THREE.Vector3(-3.95, -0.14, side * 0.78),
        new THREE.Vector3(-4.42, 0.12, side * 1.55),
        new THREE.Vector3(-4.80, 0.30, side * 2.28),
      ];
      this.addTubeCurve(g, flukeCurve, 0.14, bodyMat, Math.max(10, tubSeg - 4), Math.max(5, radSeg - 2));
    }

    // Bioluminescent glowing whale eyes
    for (const side of [-1, 1]) {
      const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.08, 10, 8));
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(2.15, 0.05, side * 0.82);
      g.add(eye);
    }

    this.root.add(outer);
    this.animGroups.push({
      group: outer,
      kind: 'whale',
      baseY: cy + yLift,
      baseRotZ: 0,
      pectoralL,
      pectoralR,
    });
  }

  private buildDigitShape(ch: '2' | '0' | '7'): THREE.Shape {
    const s = new THREE.Shape();
    if (ch === '2') {
      // Bold architectural block "2"
      s.moveTo(-1.18, 1.35);
      s.lineTo(-1.18, 2.05);
      s.lineTo(-0.55, 2.55);
      s.lineTo(0.65, 2.55);
      s.lineTo(1.22, 1.98);
      s.lineTo(1.22, 0.92);
      s.lineTo(0.55, 0.18);
      s.lineTo(-0.42, -0.82);
      s.lineTo(-0.42, -1.78);
      s.lineTo(1.26, -1.78);
      s.lineTo(1.26, -2.52);
      s.lineTo(-1.26, -2.52);
      s.lineTo(-1.26, -0.92);
      s.lineTo(0.08, 0.48);
      s.lineTo(0.46, 0.98);
      s.lineTo(0.46, 1.62);
      s.lineTo(0.22, 1.85);
      s.lineTo(-0.26, 1.85);
      s.lineTo(-0.52, 1.56);
      s.lineTo(-0.52, 1.35);
      s.closePath();
    } else if (ch === '0') {
      // Bold architectural block "0" with inner cutout hole
      s.moveTo(-0.62, 2.55);
      s.lineTo(0.62, 2.55);
      s.lineTo(1.24, 1.85);
      s.lineTo(1.24, -1.85);
      s.lineTo(0.62, -2.55);
      s.lineTo(-0.62, -2.55);
      s.lineTo(-1.24, -1.85);
      s.lineTo(-1.24, 1.85);
      s.closePath();

      const hole = new THREE.Path();
      hole.moveTo(-0.46, 1.72);
      hole.lineTo(0.46, 1.72);
      hole.lineTo(0.46, -1.72);
      hole.lineTo(-0.46, -1.72);
      hole.closePath();
      s.holes.push(hole);
    } else {
      // Bold architectural block "7"
      s.moveTo(-1.24, 2.55);
      s.lineTo(1.24, 2.55);
      s.lineTo(1.24, 1.72);
      s.lineTo(0.18, -2.52);
      s.lineTo(-0.64, -2.52);
      s.lineTo(0.42, 1.76);
      s.lineTo(-1.24, 1.76);
      s.closePath();
    }
    return s;
  }

  private build2027Sculpture(cy: number): void {
    const g = new THREE.Group();
    const yLift = 2.15;
    g.position.set(0, cy + yLift, 0);

    // Subtle deep ruby occlusion core so the crimson/gold LED drone dot-matrix shines cleanly
    const bodyMat = this.makeFresnelMaterial({
      coreHex: 0x240206,
      rimHex: 0xaa1222,
      accentHex: 0xff7b42,
      opacity: 0.36,
      rimPower: 2.6,
      gridScale: 3.6,
    });
    const edgeMat = this.makeLineMat(0xffb854, 0.32);

    const chars: Array<'2' | '0' | '2' | '7'> = ['2', '0', '2', '7'];
    const spacing = 3.55;
    const startX = -((chars.length - 1) * spacing) / 2;
    const extrudeDepth = 1.65;

    for (let i = 0; i < chars.length; i++) {
      const shape = this.buildDigitShape(chars[i]);
      const geo = this.trackGeo(
        new THREE.ExtrudeGeometry(shape, {
          depth: extrudeDepth,
          bevelEnabled: true,
          bevelThickness: 0.14,
          bevelSize: 0.10,
          bevelSegments: this.isMobile ? 1 : 2,
          curveSegments: this.isMobile ? 4 : 8,
        })
      );
      geo.translate(0, 0, -extrudeDepth * 0.5);

      const mesh = new THREE.Mesh(geo, bodyMat);
      mesh.position.set(startX + i * spacing, 0, 0);
      mesh.renderOrder = 8;
      g.add(mesh);

      // Subtle golden bevel edge accent
      const edgesGeo = this.trackGeo(new THREE.EdgesGeometry(geo, 24));
      const lines = new THREE.LineSegments(edgesGeo, edgeMat);
      lines.position.copy(mesh.position);
      lines.renderOrder = 9;
      g.add(lines);
    }

    this.root.add(g);
    this.animGroups.push({ group: g, kind: 'digits2027', baseY: cy + yLift, baseRotZ: 0 });
  }

  public rebuildForScene(sceneIdx: number): void {
    const idx = Math.max(1, Math.min(11, Math.floor(sceneIdx)));
    if (idx === this.currentScene) return;
    this.clear();
    this.currentScene = idx;

    switch (idx) {
      case 1:
        break;
      case 2:
        this.buildGoatSculpture({ cx: -5.6, cy: 0.25, cz: 1.65, scale: 1.38, facing: 1, pose: 'stand', motion: 'breathe' });
        break;
      case 3:
        this.buildGoatSculpture({ cx: -10.2, cy: -0.5, cz: 2.2, scale: 0.92, facing: 1, pose: 'lookup', motion: 'breathe' });
        break;
      case 4:
        this.buildGoatSculpture({ cx: -5.8, cy: 0.55, cz: 1.65, scale: 1.48, facing: 1, pose: 'stand', motion: 'breathe' });
        break;
      case 5:
        // Pure sheep bridge scene: NO overlapping goat sculpture
        break;
      case 6:
        this.buildGoatSculpture({ cx: -1.8, cy: 3.85, cz: 1.35, scale: 1.36, facing: 1, pose: 'stand', motion: 'crouch' });
        break;
      case 7:
        this.buildGoatSculpture({ cx: -5.8, cy: 3.15, cz: 1.25, scale: 1.22, facing: 1, pose: 'gaze' });
        this.buildWhaleSculpture({ cx: 0.8, cy: 3.05, cz: 1.25, scale: 1.56, angleDeg: 138, facing: -1 });
        break;
      case 8:
        // Solo winged leaping goat (NO whale, NO leg wires)
        this.buildGoatSculpture({ cx: 0.0, cy: 4.35, cz: 1.45, scale: 1.72, facing: 1, pose: 'leap', wings: 1.0 });
        break;
      case 9:
        this.buildGoatSculpture({ cx: -1.8, cy: 5.55, cz: 1.45, scale: 1.42, facing: 1, pose: 'leap', wings: 0.62 });
        this.buildWhaleSculpture({ cx: 1.6, cy: 2.25, cz: 0.95, scale: 1.56, angleDeg: 22, facing: 1 });
        break;
      case 10:
        // Pure drone-only 3D '2027' + goat landing front-hooves-first atop '0'
        this.buildGoatSculpture({ cx: -2.48, cy: 5.96, cz: 0.95, scale: 1.28, facing: 1, pose: 'land', motion: 'land' });
        break;
      case 11:
      default:
        // Goat walked across to the right tip of '7' and gently rubbing its head against it
        this.buildGoatSculpture({ cx: 5.22, cy: 5.58, cz: 0.95, scale: 1.08, facing: 1, pose: 'nuzzle' });
        break;
    }
  }

  public update(animTime: number, morphVal: number, beat: number, reducedMotion: boolean): void {
    const settle = THREE.MathUtils.smoothstep(morphVal, 0.56, 0.96);
    this.root.visible = settle > 0.01;
    if (!this.root.visible) return;

    for (const s of this.shaderEntries) {
      s.uniforms.uTime.value = animTime;
      s.uniforms.uBeat.value = beat;
      s.uniforms.uOpacity.value = s.baseOpacity * settle;
    }
    for (const b of this.basicEntries) {
      b.mat.opacity = b.baseOpacity * settle;
    }

    if (!reducedMotion) {
      for (const a of this.animGroups) {
        if (a.kind === 'goat') {
          if (a.wingL && a.wingR && (a.wingSpan ?? 0) > 0) {
            // Asymmetric wingbeat synced with GPU kind=7 shader + subtle Newtonian lift recoil
            const wPhase = animTime * 3.15 - 0.55;
            const flap = Math.sin(wPhase) + 0.18 * Math.sin(wPhase * 2.0);
            const rotAmp = 0.24 * Math.min(1, a.wingSpan ?? 1);
            a.wingL.rotation.x = flap * rotAmp;
            a.wingR.rotation.x = -flap * rotAmp;
            a.group.position.y = a.baseY - flap * 0.22;
            a.group.rotation.z = a.baseRotZ - flap * 0.045;
          } else if (a.nuzzle && a.headGroup) {
            // Gentle living head-rubbing motion against the right tip of '7' in Cut 11
            a.headGroup.rotation.z = (a.baseHeadRotZ ?? -0.92) + Math.sin(animTime * 2.3) * 0.14;
            a.group.position.y = a.baseY + Math.sin(animTime * 1.8) * 0.03;
          } else if (a.motion === 'breathe') {
            // Cut 02/03/04 goat breathing + subtle determined hoof stomp synced with kind=11
            const breath = Math.sin(animTime * 1.65);
            const stomp = Math.pow(Math.max(0, Math.sin(animTime * 1.35)), 6.0);
            a.group.position.y = a.baseY + breath * 0.06 - stomp * 0.09;
            a.group.position.x = (a.baseX ?? a.group.position.x) + stomp * 0.06;
          } else if (a.motion === 'crouch') {
            // Cut 06 anticipation crouch-coil synced with kind=13
            const coil = Math.pow(Math.max(0, Math.sin(animTime * 1.55)), 2.5);
            a.group.position.y = a.baseY - coil * 0.22;
            a.group.position.x = (a.baseX ?? a.group.position.x) - coil * 0.14;
            a.group.rotation.z = a.baseRotZ + coil * 0.05;
          } else if (a.motion === 'land') {
            // Cut 10 landing squash & damped rebound synced with kind=14
            const lt = (((animTime * 0.34) % 1) + 1) % 1;
            const win =
              THREE.MathUtils.smoothstep(lt, 0.0, 0.08) * (1 - THREE.MathUtils.smoothstep(lt, 0.76, 1.0));
            const imp = Math.sin(lt * 15.70796) * Math.exp(-lt * 4.2) * win;
            a.group.position.y = a.baseY - imp * 0.19;
            a.group.position.x = (a.baseX ?? a.group.position.x) + imp * 0.05;
            a.group.scale.y = (a.baseScaleY ?? 1) * (1 - 0.045 * imp);
          } else {
            a.group.position.y = a.baseY + Math.sin(animTime * 2.1) * 0.06;
          }
        } else if (a.kind === 'whale') {
          // Unified S-wave swim bob + slow graceful pectoral flipper sweep
          a.group.position.y = a.baseY + Math.sin(animTime * 2.15) * 0.22;
          a.group.rotation.z = a.baseRotZ + Math.sin(animTime * 1.85 - 0.4) * 0.055;
          if (a.pectoralL && a.pectoralR) {
            const pWave = Math.sin(animTime * 1.65) * 0.20;
            a.pectoralL.rotation.x = pWave;
            a.pectoralR.rotation.x = -pWave;
          }
        } else if (a.kind === 'digits2027') {
          a.group.position.y = a.baseY + Math.sin(animTime * 1.3) * 0.05;
        }
      }
    }
  }

  private clear(): void {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    for (const g of this.ownedGeoms) g.dispose();
    for (const m of this.ownedMats) m.dispose();
    this.ownedGeoms = [];
    this.ownedMats = [];
    this.shaderEntries = [];
    this.basicEntries = [];
    this.animGroups = [];
  }

  public dispose(): void {
    this.clear();
    this.currentScene = -1;
  }
}
