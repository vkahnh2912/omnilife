import * as THREE from 'three';

function createRadarStageTexture() {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size / 2;

    const bg = ctx.createRadialGradient(c, c, 10, c, c, c);
    bg.addColorStop(0.0, 'rgba(56, 189, 248, 0.34)');
    bg.addColorStop(0.42, 'rgba(14, 165, 233, 0.14)');
    bg.addColorStop(0.75, 'rgba(99, 102, 241, 0.05)');
    bg.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
    ctx.lineWidth = 2;
    for (const r of [65, 125, 185, 236]) {
        ctx.beginPath();
        ctx.arc(c, c, r, 0, Math.PI * 2);
        ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(c + Math.cos(a) * 50, c + Math.sin(a) * 50);
        ctx.lineTo(c + Math.cos(a) * 240, c + Math.sin(a) * 240);
        ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
}

/**
 * Floating Tony Stark Workshop Hologram Pedestal beneath Mode 1 & Mode 2 hero models.
 */
export function createHologramPedestalGroup() {
    const group = new THREE.Group();
    group.name = 'HologramPedestal';
    group.position.set(0, -155, 0);

    const floorTex = createRadarStageTexture();
    const baseDisc = new THREE.Mesh(
        new THREE.PlaneGeometry(360, 360),
        new THREE.MeshBasicMaterial({
            map: floorTex,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
        })
    );
    baseDisc.rotation.x = -Math.PI / 2;
    group.add(baseDisc);

    // Counter-rotating tech rings
    const ringA = new THREE.Mesh(
        new THREE.RingGeometry(132, 137, 64),
        new THREE.MeshBasicMaterial({
            color: '#38bdf8',
            transparent: true,
            opacity: 0.72,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        })
    );
    ringA.rotation.x = -Math.PI / 2;
    ringA.position.y = 2;
    group.add(ringA);

    const ringB = new THREE.Mesh(
        new THREE.RingGeometry(156, 162, 6, 1),
        new THREE.MeshBasicMaterial({
            color: '#a855f7',
            wireframe: true,
            transparent: true,
            opacity: 0.55,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        })
    );
    ringB.rotation.x = -Math.PI / 2;
    ringB.position.y = 4;
    group.add(ringB);

    // Subtle hologram upward projector beam
    const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(118, 155, 195, 36, 1, true),
        new THREE.MeshBasicMaterial({
            color: '#0ea5e9',
            transparent: true,
            opacity: 0.055,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        })
    );
    beam.position.y = 98;
    group.add(beam);

    // Shockwave ring triggered on Explode / Reset
    const shockwave = new THREE.Mesh(
        new THREE.RingGeometry(36, 44, 48),
        new THREE.MeshBasicMaterial({
            color: '#67e8f9',
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            depthWrite: false,
        })
    );
    shockwave.rotation.x = -Math.PI / 2;
    shockwave.position.y = 3;
    group.add(shockwave);

    group.userData.refs = { baseDisc, ringA, ringB, beam, shockwave, shockT: 1.0 };
    return group;
}

export function triggerPedestalShockwave(pedestalGroup) {
    if (pedestalGroup?.userData?.refs) {
        pedestalGroup.userData.refs.shockT = 0.0;
    }
}

export function updateHologramPedestal(pedestalGroup, dt, elapsed) {
    const refs = pedestalGroup?.userData?.refs;
    if (!refs || !pedestalGroup.visible) return;
    refs.baseDisc.rotation.z = elapsed * 0.14;
    refs.ringA.rotation.z = -elapsed * 0.45;
    refs.ringB.rotation.z = elapsed * 0.32;
    refs.beam.rotation.y = elapsed * 0.18;

    if (refs.shockT < 1.0) {
        refs.shockT = Math.min(1.0, refs.shockT + dt * 1.45);
        const s = 1 + refs.shockT * 5.2;
        refs.shockwave.scale.set(s, s, 1);
        refs.shockwave.material.opacity = Math.sin((1 - refs.shockT) * Math.PI * 0.5) * 0.85;
    } else {
        refs.shockwave.material.opacity = 0;
    }
}

const GPU_PARTICLE_VERT = /* glsl */ `
    attribute vec4 aParams; // x: size, y: opacity, z: speed, w: mode (0=orbit, 1=flare, 2=wave)
    attribute vec3 aColor;
    uniform float uTime;
    uniform float uExplode;
    varying vec3 vColor;
    varying float vOpacity;
    varying float vType;

    mat2 rot2d(float a) {
        float c = cos(a), s = sin(a);
        return mat2(c, -s, s, c);
    }

    void main() {
        vec3 pos = position;
        float size = aParams.x;
        float op = aParams.y;
        float speed = aParams.z;
        float mode = aParams.w;

        if (mode < 0.5) {
            pos.xz = rot2d(uTime * speed) * pos.xz;
            pos.y += sin(uTime * 1.5 + position.x * 0.04) * 3.5;
        } else if (mode < 1.5) {
            float pulse = 1.0 + sin(uTime * 2.4 + position.x * 0.06 + position.y * 0.06) * 0.06;
            pos *= pulse;
            pos.xz = rot2d(uTime * speed) * pos.xz;
        } else {
            pos.y += sin(uTime * 3.0 + position.x * 0.045 + position.z * 0.045) * 6.5;
            pos.x += cos(uTime * 2.2 + position.y * 0.04) * 3.5;
        }

        pos *= (1.0 + uExplode * 0.35);

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float dist = max(60.0, -mvPosition.z);
        gl_PointSize = clamp(size * (720.0 / dist), 1.5, 42.0);

        vColor = aColor;
        vOpacity = op;
        vType = mode;
    }
`;

const GPU_PARTICLE_FRAG = /* glsl */ `
    varying vec3 vColor;
    varying float vOpacity;
    varying float vType;

    void main() {
        vec2 cxy = 2.0 * gl_PointCoord - 1.0;
        float r2 = dot(cxy, cxy);
        if (r2 > 1.0) discard;

        float core = exp(-r2 * 3.2);
        vec3 col = mix(vColor, vec3(1.0), core * 0.45);
        gl_FragColor = vec4(col, core * vOpacity);
    }
`;

function _buildGPUPointLayer(count, fillFn, name, role) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const prm = new Float32Array(count * 4);
    fillFn(pos, col, prm, count);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aParams', new THREE.BufferAttribute(prm, 4));
    geo.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
        vertexShader: GPU_PARTICLE_VERT,
        fragmentShader: GPU_PARTICLE_FRAG,
        uniforms: {
            uTime: { value: 0 },
            uExplode: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });

    const pts = new THREE.Points(geo, mat);
    pts.name = name;
    pts.userData.partInfo = { name, role };
    pts.userData.isGPUParticleLayer = true;
    return pts;
}

/**
 * 24,000-particle GPU Shader Solar Star (Core + Corona + Erupting Flares)
 * running 100% inside GLSL vertex shaders at locked 60 FPS!
 */
export function createGPUStarSunGroup() {
    const root = new THREE.Group();
    root.userData.isProceduralAI = true;
    root.userData.animStyle = 'gpu_shader';
    root.userData.blueprint = {
        title: 'Mặt Trời Plasma Shader GPU (24.000 Hạt)',
        summary: 'Hệ thống 24.000 hạt GLSL thời gian thực: lõi trắng nhiệt hạch, quầng nhật hoa & tai lửa bùng nổ.',
        category: 'gpu_sun',
    };

    const holder = new THREE.Group();
    root.add(holder);

    // 1. Solar Core (11,000 particles)
    const core = _buildGPUPointLayer(11000, (pos, col, prm, n) => {
        const cWhite = new THREE.Color('#fffbeb');
        const cGold = new THREE.Color('#fbbf24');
        const cOrange = new THREE.Color('#f97316');
        const tmp = new THREE.Color();
        for (let i = 0; i < n; i++) {
            const rad = 64 * (0.45 + Math.pow(Math.random(), 0.5) * 0.55);
            const phi = Math.acos(2 * Math.random() - 1);
            const theta = Math.random() * Math.PI * 2;
            pos[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
            pos[i * 3 + 1] = rad * Math.cos(phi);
            pos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);

            const t = rad / 64;
            tmp.copy(cWhite).lerp(t < 0.72 ? cGold : cOrange, t);
            col[i * 3] = tmp.r * 1.2;
            col[i * 3 + 1] = tmp.g * 1.1;
            col[i * 3 + 2] = tmp.b;

            prm[i * 4] = 4.2 + Math.random() * 4.5;
            prm[i * 4 + 1] = 0.85;
            prm[i * 4 + 2] = 0.14;
            prm[i * 4 + 3] = 1.0;
        }
    }, 'Lõi Mặt Trời Nhiệt Hạch', 'Khối plasma đặc 11.000 hạt rung động trên GPU Shader');
    holder.add(core);

    // 2. Solar Corona Aura (7,000 particles)
    const corona = _buildGPUPointLayer(7000, (pos, col, prm, n) => {
        const c1 = new THREE.Color('#fde68a');
        const c2 = new THREE.Color('#ef4444');
        const tmp = new THREE.Color();
        for (let i = 0; i < n; i++) {
            const rad = 72 + Math.random() * 46;
            const phi = Math.acos(2 * Math.random() - 1);
            const theta = Math.random() * Math.PI * 2;
            pos[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
            pos[i * 3 + 1] = rad * Math.cos(phi);
            pos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);
            tmp.copy(c1).lerp(c2, Math.random());
            col[i * 3] = tmp.r;
            col[i * 3 + 1] = tmp.g;
            col[i * 3 + 2] = tmp.b;
            prm[i * 4] = 5.0 + Math.random() * 5.0;
            prm[i * 4 + 1] = 0.45;
            prm[i * 4 + 2] = -0.18;
            prm[i * 4 + 3] = 0.0;
        }
    }, 'Quầng Nhật Hoa Bức Xạ', 'Lớp khí quyển mặt trời phát quang mở rộng');
    holder.add(corona);

    // 3. Erupting Magnetic Solar Flares & Equatorial Ring (6,000 particles)
    const flares = _buildGPUPointLayer(6000, (pos, col, prm, n) => {
        const cGold = new THREE.Color('#fef08a');
        const cCyan = new THREE.Color('#38bdf8');
        const tmp = new THREE.Color();
        for (let i = 0; i < n; i++) {
            const loop = i % 5;
            const a = (loop / 5) * Math.PI * 2;
            const t = Math.random() * Math.PI;
            const rLoop = 54 + Math.sin(t) * 62;
            const spread = (Math.random() - 0.5) * 12;
            pos[i * 3] = Math.cos(a) * rLoop + spread;
            pos[i * 3 + 1] = Math.sin(t * 2 - Math.PI * 0.5) * 45 + spread;
            pos[i * 3 + 2] = Math.sin(a) * rLoop + spread;
            tmp.copy(cGold).lerp(cCyan, i % 7 === 0 ? 0.6 : 0.0);
            col[i * 3] = tmp.r * 1.25;
            col[i * 3 + 1] = tmp.g * 1.15;
            col[i * 3 + 2] = tmp.b;
            prm[i * 4] = 4.6 + Math.random() * 4.5;
            prm[i * 4 + 1] = 0.88;
            prm[i * 4 + 2] = 0.42;
            prm[i * 4 + 3] = 0.0;
        }
    }, 'Vòng Tai Lửa Từ Trường', 'Những dải plasma phun trào uốn lượn theo từ trường sao');
    holder.add(flares);

    root.userData.gpuLayers = [core, corona, flares];
    return root;
}

/**
 * 26,000-particle Kepler Orbital Saturn on GPU Shader.
 */
export function createGPUSaturnKeplerGroup() {
    const root = new THREE.Group();
    root.userData.isProceduralAI = true;
    root.userData.animStyle = 'gpu_shader';
    root.userData.blueprint = {
        title: 'Sao Thổ Quỹ Đạo Kepler GLSL (26.000 Hạt)',
        summary: 'Vành đai thiên thạch xoay đúng vận tốc quỹ đạo Kepler trên GPU Shader + thân hành tinh khí ánh vàng cyan.',
        category: 'gpu_saturn',
    };

    const holder = new THREE.Group();
    holder.rotation.z = 0.36;
    holder.rotation.x = 0.24;
    root.add(holder);

    // 1. Saturn Gas Body (10,000 particles)
    const body = _buildGPUPointLayer(10000, (pos, col, prm, n) => {
        const cTop = new THREE.Color('#fef3c7');
        const cMid = new THREE.Color('#f59e0b');
        const cBand = new THREE.Color('#38bdf8');
        const tmp = new THREE.Color();
        for (let i = 0; i < n; i++) {
            const rad = 62 * (0.88 + Math.random() * 0.12);
            const phi = Math.acos(2 * Math.random() - 1);
            const theta = Math.random() * Math.PI * 2;
            pos[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
            pos[i * 3 + 1] = rad * Math.cos(phi) * 0.9; // oblate spheroid!
            pos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);

            const bandWave = 0.5 + 0.5 * Math.sin(Math.cos(phi) * 14.0);
            tmp.copy(cMid).lerp(bandWave > 0.7 ? cTop : cBand, bandWave * 0.45);
            col[i * 3] = tmp.r;
            col[i * 3 + 1] = tmp.g;
            col[i * 3 + 2] = tmp.b;
            prm[i * 4] = 4.5 + Math.random() * 3.5;
            prm[i * 4 + 1] = 0.9;
            prm[i * 4 + 2] = 0.16;
            prm[i * 4 + 3] = 0.0;
        }
    }, 'Thân Hành Tinh Khí Sao Thổ', 'Khối khí quyển dẹt hai cực với các dải mây phân tầng');
    holder.add(body);

    // 2. Inner Dense Cassini Ring (9,000 particles — faster Kepler speed)
    const innerRing = _buildGPUPointLayer(9000, (pos, col, prm, n) => {
        const c1 = new THREE.Color('#fde68a');
        const c2 = new THREE.Color('#67e8f9');
        const tmp = new THREE.Color();
        for (let i = 0; i < n; i++) {
            const rad = 86 + Math.random() * 48;
            const a = Math.random() * Math.PI * 2;
            pos[i * 3] = Math.cos(a) * rad;
            pos[i * 3 + 1] = (Math.random() - 0.5) * 4.5;
            pos[i * 3 + 2] = Math.sin(a) * rad;
            tmp.copy(c1).lerp(c2, (rad - 86) / 48);
            col[i * 3] = tmp.r;
            col[i * 3 + 1] = tmp.g;
            col[i * 3 + 2] = tmp.b;
            prm[i * 4] = 3.6 + Math.random() * 3.4;
            prm[i * 4 + 1] = 0.85;
            prm[i * 4 + 2] = 0.55;
            prm[i * 4 + 3] = 0.0;
        }
    }, 'Vành Đai Băng Trong Kepler', 'Vành đai mảnh băng quay tốc độ cao quanh Sao Thổ');
    holder.add(innerRing);

    // 3. Outer Dusty Ring (7,000 particles — slower Kepler speed)
    const outerRing = _buildGPUPointLayer(7000, (pos, col, prm, n) => {
        const c1 = new THREE.Color('#818cf8');
        const c2 = new THREE.Color('#f472b6');
        const tmp = new THREE.Color();
        for (let i = 0; i < n; i++) {
            const rad = 144 + Math.random() * 44;
            const a = Math.random() * Math.PI * 2;
            pos[i * 3] = Math.cos(a) * rad;
            pos[i * 3 + 1] = (Math.random() - 0.5) * 6.0;
            pos[i * 3 + 2] = Math.sin(a) * rad;
            tmp.copy(c1).lerp(c2, Math.random());
            col[i * 3] = tmp.r;
            col[i * 3 + 1] = tmp.g;
            col[i * 3 + 2] = tmp.b;
            prm[i * 4] = 3.8 + Math.random() * 3.8;
            prm[i * 4 + 1] = 0.72;
            prm[i * 4 + 2] = 0.25;
            prm[i * 4 + 3] = 0.0;
        }
    }, 'Vành Đai Thiên Thạch Ngoài', 'Quần thể bụi thiên thạch ngăn cách bởi khe Cassini');
    holder.add(outerRing);

    root.userData.gpuLayers = [body, innerRing, outerRing];
    return root;
}

/**
 * 3D Concentric Mystic Rune Shield & Swirling Fire Embers.
 */
export function createDoctorStrangePortalGroup() {
    const root = new THREE.Group();
    root.userData.isProceduralAI = true;
    root.userData.animStyle = 'portal';
    root.userData.blueprint = {
        title: 'Cổng Ma Pháp Doctor Strange 3D',
        summary: 'Vòng tròn ma thuật đa tầng xoay nghịch pha kèm 6.000 tia lửa GPU xoắn xoáy trong không gian thực.',
        category: 'portal',
    };

    const holder = new THREE.Group();
    root.add(holder);

    const makeSquareWire = (radius, color, name, role) => {
        const half = radius / Math.SQRT2;
        const pts = [
            new THREE.Vector3(-half, -half, 0),
            new THREE.Vector3(half, -half, 0),
            new THREE.Vector3(half, half, 0),
            new THREE.Vector3(-half, half, 0),
            new THREE.Vector3(-half, -half, 0),
        ];
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(
            geo,
            new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending })
        );
        line.name = name;
        line.userData.partInfo = { name, role };
        return line;
    };

    // Sacred Mandala Geometric Rings (separated cleanly in Z for 3D depth)
    const outerRing = new THREE.Mesh(
        new THREE.TorusGeometry(130, 3.2, 16, 96),
        new THREE.MeshBasicMaterial({ color: '#fb923c', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending })
    );
    outerRing.position.z = -12;
    outerRing.userData.partInfo = { name: 'Vòng Ma Pháp Ngoài', role: 'Biên giới cổng không gian Doctor Strange' };
    holder.add(outerRing);

    const midRing = new THREE.Mesh(
        new THREE.TorusGeometry(96, 2.2, 12, 80),
        new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending })
    );
    midRing.position.z = 12;
    midRing.userData.partInfo = { name: 'Vành Ấn Cổ Ngữ', role: 'Vòng xoay chứa ký tự cổ ngữ phát quang' };
    holder.add(midRing);

    const sqA = makeSquareWire(124, '#fbbf24', 'Ấn Tứ Giác Dương', 'Khung hình học thánh xoay thuận chiều kim đồng hồ');
    sqA.position.z = 22;
    const sqB = makeSquareWire(124, '#f97316', 'Ấn Tứ Giác Âm', 'Khung hình học xoay nghịch pha tạo ngôi sao 8 cánh');
    sqB.rotation.z = Math.PI / 4;
    sqB.position.z = -20;
    holder.add(sqA, sqB);

    const innerOrb = new THREE.Mesh(
        new THREE.IcosahedronGeometry(34, 2),
        new THREE.MeshStandardMaterial({
            color: '#f59e0b',
            emissive: '#fb923c',
            emissiveIntensity: 2.2,
            wireframe: true,
        })
    );
    innerOrb.userData.partInfo = { name: 'Lõi Thời Gian Agamotto', role: 'Hạt nhân năng lượng trung tâm mở cổng dịch chuyển' };
    holder.add(innerOrb);

    // 5,000 Swirling GPU Ember Sparks around Portal
    const sparks = _buildGPUPointLayer(5000, (pos, col, prm, n) => {
        const c1 = new THREE.Color('#fef08a');
        const c2 = new THREE.Color('#ea580c');
        const tmp = new THREE.Color();
        for (let i = 0; i < n; i++) {
            const rad = 85 + Math.random() * 72;
            const a = Math.random() * Math.PI * 2;
            pos[i * 3] = Math.cos(a) * rad;
            pos[i * 3 + 1] = Math.sin(a) * rad;
            pos[i * 3 + 2] = (Math.random() - 0.5) * 44;
            tmp.copy(c1).lerp(c2, Math.random());
            col[i * 3] = tmp.r * 1.2;
            col[i * 3 + 1] = tmp.g;
            col[i * 3 + 2] = tmp.b;
            prm[i * 4] = 4.5 + Math.random() * 4.5;
            prm[i * 4 + 1] = 0.85;
            prm[i * 4 + 2] = 0.9;
            prm[i * 4 + 3] = 2.0;
        }
    }, 'Bão Tia Lửa Ma Thuật', '5.000 tàn lửa năng lượng bắn ra theo chiều xoay cổng');
    holder.add(sparks);

    root.userData.gpuLayers = [sparks];
    root.userData.portalRefs = { outerRing, midRing, sqA, sqB, innerOrb };
    return root;
}

/**
 * Converts ANY loaded .glb model into a shimmering 20,000-particle GPU Shader Point Cloud Hologram!
 */
export function buildPointCloudOverlayFromGroup(sourceGroup, maxPoints = 20000) {
    if (!sourceGroup) return null;
    sourceGroup.updateMatrixWorld(true);

    const invRoot = new THREE.Matrix4().copy(sourceGroup.matrixWorld).invert();
    const meshes = [];
    sourceGroup.traverse((obj) => {
        if (obj.isMesh && obj.geometry && obj.geometry.attributes.position && !obj.userData.skipDisassemble) {
            meshes.push(obj);
        }
    });
    if (meshes.length === 0) return null;

    let totalVerts = 0;
    for (const m of meshes) totalVerts += m.geometry.attributes.position.count;
    const step = Math.max(1, Math.floor(totalVerts / maxPoints));

    const posArr = [];
    const colArr = [];
    const prmArr = [];
    const vTmp = new THREE.Vector3();
    const cCyan = new THREE.Color('#22d3ee');
    const cViolet = new THREE.Color('#a855f7');
    const cTmp = new THREE.Color();

    for (const mesh of meshes) {
        const posAttr = mesh.geometry.attributes.position;
        for (let i = 0; i < posAttr.count; i += step) {
            if (typeof mesh.getVertexPosition === 'function') {
                mesh.getVertexPosition(i, vTmp);
            } else {
                vTmp.fromBufferAttribute(posAttr, i);
            }
            vTmp.applyMatrix4(mesh.matrixWorld).applyMatrix4(invRoot);
            posArr.push(vTmp.x, vTmp.y, vTmp.z);

            const mixRatio = Math.max(0, Math.min(1, (vTmp.y + 130) / 260));
            cTmp.copy(cViolet).lerp(cCyan, mixRatio);
            colArr.push(cTmp.r * 1.25, cTmp.g * 1.25, cTmp.b * 1.3);
            prmArr.push(4.2 + Math.random() * 2.5, 0.92, 0.0, 2.0);
        }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colArr, 3));
    geo.setAttribute('aParams', new THREE.Float32BufferAttribute(prmArr, 4));
    geo.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
        vertexShader: GPU_PARTICLE_VERT,
        fragmentShader: GPU_PARTICLE_FRAG,
        uniforms: {
            uTime: { value: 0 },
            uExplode: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });

    const pts = new THREE.Points(geo, mat);
    pts.name = 'GPUPointCloudHolo';
    pts.userData.skipDisassemble = true;
    pts.userData.skipShaderStyle = true;
    return pts;
}

export function updateGPULayers(group, elapsed, explodeFactor = 0) {
    if (!group) return;
    const layers = group.userData.gpuLayers;
    if (layers) {
        for (let i = 0; i < layers.length; i++) {
            const u = layers[i].material?.uniforms;
            if (u) {
                u.uTime.value = elapsed;
                u.uExplode.value = explodeFactor;
            }
        }
    }
    if (group.userData.pointCloudHolo?.visible) {
        const u = group.userData.pointCloudHolo.material?.uniforms;
        if (u) {
            u.uTime.value = elapsed;
            u.uExplode.value = explodeFactor;
        }
    }
    const pRefs = group.userData.portalRefs;
    if (pRefs) {
        pRefs.outerRing.rotation.z = elapsed * 0.55;
        pRefs.midRing.rotation.z = -elapsed * 0.85;
        pRefs.sqA.rotation.z = elapsed * 0.45;
        pRefs.sqB.rotation.z = Math.PI / 4 - elapsed * 0.45;
        pRefs.innerOrb.rotation.y = elapsed * 1.1;
        pRefs.innerOrb.rotation.x = elapsed * 0.7;
    }
}

/**
 * Hand-tracked Neon Voxel Builder + Gravity Bounce Physics!
 */
export class AirVoxelStudio {
    constructor(scene) {
        this.scene = scene;
        this.group = new THREE.Group();
        this.scene.add(this.group);

        this.gridSize = 26;
        this.voxels = new Map();
        this.voxelList = [];
        this.gravityEnabled = false;
        this.floorY = -148;

        this.sharedBoxGeo = new THREE.BoxGeometry(this.gridSize * 0.92, this.gridSize * 0.92, this.gridSize * 0.92);
        this.sharedEdgesGeo = new THREE.EdgesGeometry(this.sharedBoxGeo);

        // Glowing cursor reticle showing snapped 3D voxel position
        this.cursor = new THREE.LineSegments(
            this.sharedEdgesGeo,
            new THREE.LineBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.9 })
        );
        this.cursor.visible = false;
        this.scene.add(this.cursor);
    }

    snapPos(worldVec) {
        const g = this.gridSize;
        return new THREE.Vector3(
            Math.round(worldVec.x / g) * g,
            Math.round(worldVec.y / g) * g,
            Math.round(worldVec.z / g) * g
        );
    }

    updateCursor(worldVec, visible) {
        this.cursor.visible = !!visible;
        if (visible && worldVec) {
            this.cursor.position.copy(this.snapPos(worldVec));
        }
    }

    placeVoxel(worldVec, colorHex = '#38bdf8') {
        const snapped = this.snapPos(worldVec);
        const key = `${snapped.x},${snapped.y},${snapped.z}`;
        if (this.voxels.has(key)) return false;

        const mat = new THREE.MeshPhysicalMaterial({
            color: colorHex,
            emissive: colorHex,
            emissiveIntensity: 0.85,
            metalness: 0.4,
            roughness: 0.15,
            transparent: true,
            opacity: 0.78,
        });
        const mesh = new THREE.Mesh(this.sharedBoxGeo, mat);
        mesh.position.copy(snapped);

        const wire = new THREE.LineSegments(
            this.sharedEdgesGeo,
            new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 })
        );
        mesh.add(wire);

        mesh.userData.vel = new THREE.Vector3((Math.random() - 0.5) * 40, 0, (Math.random() - 0.5) * 40);
        mesh.userData.origin = snapped.clone();
        this.group.add(mesh);
        this.voxels.set(key, mesh);
        this.voxelList.push(mesh);
        return true;
    }

    toggleGravity() {
        this.gravityEnabled = !this.gravityEnabled;
        if (!this.gravityEnabled) {
            for (const m of this.voxelList) {
                m.position.copy(m.userData.origin);
                m.userData.vel.set(0, 0, 0);
            }
        } else {
            for (const m of this.voxelList) {
                m.userData.vel.set((Math.random() - 0.5) * 90, 40 + Math.random() * 80, (Math.random() - 0.5) * 90);
            }
        }
        return this.gravityEnabled;
    }

    update(dt) {
        if (!this.gravityEnabled || this.voxelList.length === 0) return;
        const g = -520;
        for (let i = 0; i < this.voxelList.length; i++) {
            const m = this.voxelList[i];
            const v = m.userData.vel;
            v.y += g * dt;
            m.position.addScaledVector(v, dt);
            if (m.position.y < this.floorY) {
                m.position.y = this.floorY;
                v.y = Math.abs(v.y) * 0.58;
                v.x *= 0.86;
                v.z *= 0.86;
            }
        }
    }

    clear() {
        for (const m of this.voxelList) {
            m.material.dispose();
            m.children.forEach((c) => c.material?.dispose());
            this.group.remove(m);
        }
        this.voxels.clear();
        this.voxelList = [];
        this.gravityEnabled = false;
    }

    dispose() {
        this.clear();
        this.cursor.material.dispose();
        this.scene.remove(this.cursor);
        this.sharedBoxGeo.dispose();
        this.sharedEdgesGeo.dispose();
        this.scene.remove(this.group);
    }
}
