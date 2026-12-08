import * as THREE from 'three';

let sharedGlowTexture = null;

export function getSharedGlowTexture() {
    if (sharedGlowTexture) return sharedGlowTexture;
    const size = 96;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.25, 'rgba(255, 255, 255, 0.90)');
    grad.addColorStop(0.52, 'rgba(180, 235, 255, 0.35)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    sharedGlowTexture = new THREE.CanvasTexture(canvas);
    sharedGlowTexture.needsUpdate = true;
    return sharedGlowTexture;
}

export const AAA_MODEL_PRESETS = {
    robot: {
        id: 'robot',
        file: 'assets/RobotExpressive.glb',
        title: '🤖 Robot AI Biểu Cảm (Three.js)',
        desc: 'Mô hình robot PBR có khớp xương & 14 động tác biểu cảm. Mở 2 bàn tay để phân tách các mảng giáp, chỉ ngón trỏ để soi chi tiết.',
        defaultShader: 'pbr',
        targetSize: 270,
    },
    helmet: {
        id: 'helmet',
        file: 'assets/DamagedHelmet.glb',
        title: '🪖 Mũ Giáp Cyber Iron-SciFi (Khronos)',
        desc: 'Mũ giáp PBR chiến đấu kinh điển với kính visor phát sáng HDR. Mở 2 bàn tay để tách thành 8 mảnh giáp không gian!',
        defaultShader: 'pbr',
        targetSize: 240,
    },
    iondrive: {
        id: 'iondrive',
        file: 'assets/PrimaryIonDrive.glb',
        title: '⚡ Lò Phản Ứng Động Cơ Ion (Three.js)',
        desc: 'Động cơ phi thuyền vũ trụ phát quang nhiều tầng tuabin. Tuyệt đẹp khi bật Phân tách + Giải thể hạt!',
        defaultShader: 'pbr',
        targetSize: 275,
    },
    ferrari: {
        id: 'ferrari',
        file: 'assets/ferrari.glb',
        title: '🏎️ Siêu Xe Ferrari 458 3D (Nén Draco)',
        desc: 'Mô hình 51 chi tiết gồm bánh xe, thân vỏ, kính & nội thất. Chụm 2 tay để kéo rời từng bánh xe và vỏ xe trong không trung!',
        defaultShader: 'pbr',
        targetSize: 310,
    },
    dragon: {
        id: 'dragon',
        file: 'assets/DragonAttenuation.glb',
        title: '🐉 Rồng Pha Lê Huyền Ảo (Khronos)',
        desc: 'Rồng điêu khắc PBR vật liệu xuyên thấu & vảy vàng óng ánh dưới ánh sáng môi trường studio.',
        defaultShader: 'pbr',
        targetSize: 280,
    },
    brainstem: {
        id: 'brainstem',
        file: 'assets/BrainStem.glb',
        title: '🦾 Chiến Binh Cơ Khí BrainStem (Khronos)',
        desc: 'Robot cơ giáp có chuyển động tuần hoàn. Hỗ trợ chuyển đổi tức thì sang Hologram Iron-Man hoặc X-Ray Dây đồng.',
        defaultShader: 'pbr',
        targetSize: 265,
    },
    stan: {
        id: 'stan',
        file: 'assets/Stan.gltf',
        title: '🧑 Nhân Vật Stan Cổ Điển',
        desc: 'Nhân vật 3D nguyên bản kèm đầy đủ động tác vẫy tay, nhảy, đấm, khiêu vũ.',
        defaultShader: 'pbr',
        targetSize: 255,
    },
};

/**
 * Matches Mode 2 user prompts (Vietnamese or English) against AAA real .glb assets or special 3D cosmic sculptures
 * instead of falling back to cheap 2D primitives.
 */
export function resolvePromptToRealAsset(promptText = '') {
    const t = promptText.toLowerCase();
    if (/cổng|doctor strange|ma thuật|phép thuật|mandala|portal|bùa/.test(t)) {
        return { type: 'portal', title: 'Cổng Ma Pháp Doctor Strange 3D' };
    }
    if (/mặt trời|nhật hoa|plasma|sun/.test(t)) {
        return { type: 'gpu_sun', title: 'Mặt Trời Plasma Shader GPU (24.000 Hạt)' };
    }
    if (/sao thổ|kepler|saturn/.test(t)) {
        return { type: 'gpu_saturn', title: 'Sao Thổ Quỹ Đạo Kepler GLSL (26.000 Hạt)' };
    }
    if (/vũ trụ|thiên hà|hành tinh|hố đen|trái đất|cosmos|universe|galaxy|planet|solar/.test(t)) {
        return { type: 'cosmic', title: 'Hệ Vũ Trụ & Hố Đen Hologram 3D' };
    }
    if (/mũ|giáp|iron man|tony|helmet|phi hành gia|nón/.test(t)) {
        return { type: 'glb', preset: 'helmet', shader: /hạt|point|lượng tử/.test(t) ? 'points' : /hologram|xanh|neon/.test(t) ? 'hologram' : 'pbr' };
    }
    if (/xe|ô tô|ferrari|siêu xe|car|đua/.test(t)) {
        return { type: 'glb', preset: 'ferrari', shader: /hạt|point/.test(t) ? 'points' : /hologram|xanh/.test(t) ? 'hologram' : /vàng/.test(t) ? 'gold' : 'pbr' };
    }
    if (/động cơ|lò phản ứng|phi thuyền|tên lửa|ion|reactor|engine|spaceship|tàu/.test(t)) {
        return { type: 'glb', preset: 'iondrive', shader: /hạt|point/.test(t) ? 'points' : /hologram/.test(t) ? 'hologram' : 'pbr' };
    }
    if (/rồng|phượng hoàng|quái thú|dragon|phoenix|linh thú/.test(t)) {
        return {
            type: 'glb',
            preset: 'dragon',
            shader: /hạt|point/.test(t) ? 'points' : /lửa|vàng|phượng hoàng|hoàng kim/.test(t) ? 'gold' : /hologram|xanh/.test(t) ? 'hologram' : 'pbr',
        };
    }
    if (/thiên thần|chiến binh|cơ giáp|mecha|angel|brainstem/.test(t)) {
        return {
            type: 'glb',
            preset: /thiên thần|angel/.test(t) ? 'robot' : 'brainstem',
            shader: /hạt|point/.test(t) ? 'points' : /vàng|thiên thần|hoàng kim/.test(t) ? 'gold' : /hologram/.test(t) ? 'hologram' : 'pbr',
        };
    }
    if (/robot|người máy|cyber|android|bot/.test(t)) {
        return { type: 'glb', preset: 'robot', shader: /hạt|point/.test(t) ? 'points' : /hologram/.test(t) ? 'hologram' : 'pbr' };
    }
    return { type: 'blueprint' };
}

/**
 * Splits a single high-poly static mesh (like DamagedHelmet.glb with 1 mesh) into 8 radial 3D octant sub-meshes
 * preserving exact world transforms, normals, and UVs so users can explode and grab individual pieces!
 */
export function splitStaticSingleMeshIntoOctants(rootGroup) {
    const meshes = [];
    rootGroup.traverse((obj) => {
        if (obj.isMesh && !obj.userData.skipDisassemble) meshes.push(obj);
    });
    if (meshes.length !== 1) return false;
    const srcMesh = meshes[0];
    if (srcMesh.isSkinnedMesh || !srcMesh.geometry) return false;

    const geo = srcMesh.geometry;
    const posAttr = geo.attributes.position;
    if (!posAttr || posAttr.count < 120) return false;

    const index = geo.index;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);
    if (triCount < 60) return false;

    geo.computeBoundingBox();
    const center = new THREE.Vector3();
    geo.boundingBox.getCenter(center);

    const octantTris = Array.from({ length: 8 }, () => []);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const centroid = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
        const i0 = index ? index.getX(t * 3) : t * 3;
        const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

        a.fromBufferAttribute(posAttr, i0);
        b.fromBufferAttribute(posAttr, i1);
        c.fromBufferAttribute(posAttr, i2);
        centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3);

        const oct =
            (centroid.x >= center.x ? 1 : 0) |
            (centroid.y >= center.y ? 2 : 0) |
            (centroid.z >= center.z ? 4 : 0);
        octantTris[oct].push(i0, i1, i2);
    }

    const parent = srcMesh.parent;
    if (!parent) return false;

    const partNames = [
        'Mảng Dưới Trái Sau',
        'Mảng Dưới Phải Sau',
        'Mảng Trên Trái Sau',
        'Mảng Trên Phải Sau',
        'Mảng Dưới Trái Trước',
        'Mảng Dưới Phải Trước',
        'Mảng Trên Trái Trước',
        'Mảng Trên Phải Trước',
    ];

    const chunkHolder = new THREE.Group();
    chunkHolder.name = `${srcMesh.name || 'Model'}_Chunks`;
    chunkHolder.position.copy(srcMesh.position);
    chunkHolder.quaternion.copy(srcMesh.quaternion);
    chunkHolder.scale.copy(srcMesh.scale);

    const hasNormal = !!geo.attributes.normal;
    const hasUv = !!geo.attributes.uv;
    const hasTangent = !!geo.attributes.tangent;

    let created = 0;
    for (let o = 0; o < 8; o++) {
        const list = octantTris[o];
        if (list.length === 0) continue;

        const subGeo = new THREE.BufferGeometry();
        const subPos = new Float32Array(list.length * 3);
        const subNorm = hasNormal ? new Float32Array(list.length * 3) : null;
        const subUv = hasUv ? new Float32Array(list.length * 2) : null;
        const subTan = hasTangent ? new Float32Array(list.length * 4) : null;

        for (let k = 0; k < list.length; k++) {
            const vi = list[k];
            subPos[k * 3] = posAttr.getX(vi);
            subPos[k * 3 + 1] = posAttr.getY(vi);
            subPos[k * 3 + 2] = posAttr.getZ(vi);
            if (subNorm) {
                subNorm[k * 3] = geo.attributes.normal.getX(vi);
                subNorm[k * 3 + 1] = geo.attributes.normal.getY(vi);
                subNorm[k * 3 + 2] = geo.attributes.normal.getZ(vi);
            }
            if (subUv) {
                subUv[k * 2] = geo.attributes.uv.getX(vi);
                subUv[k * 2 + 1] = geo.attributes.uv.getY(vi);
            }
            if (subTan) {
                subTan[k * 4] = geo.attributes.tangent.getX(vi);
                subTan[k * 4 + 1] = geo.attributes.tangent.getY(vi);
                subTan[k * 4 + 2] = geo.attributes.tangent.getZ(vi);
                subTan[k * 4 + 3] = geo.attributes.tangent.getW(vi);
            }
        }

        subGeo.setAttribute('position', new THREE.BufferAttribute(subPos, 3));
        if (subNorm) subGeo.setAttribute('normal', new THREE.BufferAttribute(subNorm, 3));
        if (subUv) subGeo.setAttribute('uv', new THREE.BufferAttribute(subUv, 2));
        if (subTan) subGeo.setAttribute('tangent', new THREE.BufferAttribute(subTan, 4));
        subGeo.computeBoundingBox();
        subGeo.computeBoundingSphere();

        const chunkMesh = new THREE.Mesh(subGeo, srcMesh.material);
        chunkMesh.name = partNames[o];
        chunkMesh.castShadow = srcMesh.castShadow;
        chunkMesh.receiveShadow = srcMesh.receiveShadow;
        chunkMesh.userData.partInfo = {
            name: partNames[o],
            role: 'Mảnh cấu trúc tách rời 3D — kéo từng mảnh bằng cử chỉ chụm tay',
        };
        chunkHolder.add(chunkMesh);
        created++;
    }

    if (created > 1) {
        parent.add(chunkHolder);
        parent.remove(srcMesh);
        geo.dispose();
        return true;
    }
    return false;
}

/**
 * Normalizes any loaded GLTF scene into a unit-1.0 wrapper group scaled to `targetSize` around (0,0,0),
 * so camera framing, rotation, dragging, and explosion behave consistently across all models.
 */
export function normalizeLoadedModel(gltfScene, targetSize = 260) {
    gltfScene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gltfScene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const normScale = targetSize / maxDim;

    const innerHolder = new THREE.Group();
    innerHolder.name = 'NormalizedInnerHolder';
    innerHolder.scale.setScalar(normScale);
    gltfScene.position.sub(center);
    innerHolder.add(gltfScene);

    const wrapper = new THREE.Group();
    wrapper.name = 'NormalizedModelWrapper';
    wrapper.add(innerHolder);
    wrapper.userData.normScale = normScale;
    wrapper.updateMatrixWorld(true);

    splitStaticSingleMeshIntoOctants(wrapper);
    prepareModelForDisassembly(wrapper);
    return wrapper;
}

/**
 * Builds a high-detail volumetric 3D Cosmic Blackhole & Planetary Hologram Sculpture for Mode 2
 * ("vũ trụ", "hành tinh", "hố đen") using real PBR + HDR emissive shaders + orbiting planets.
 */
export function buildCosmicUniverseGroup() {
    const root = new THREE.Group();
    root.userData.isProceduralAI = true;
    root.userData.animStyle = 'orbit';
    root.userData.blueprint = {
        title: 'Hệ Vũ Trụ & Hố Đen Lượng Tử 3D',
        summary: 'Mặt trời lõi Plasma HDR, đĩa bồi tụ năng lượng và các hành tinh quay theo quỹ đạo thực. Mở 2 bàn tay để phân tách các thiên thể!',
        category: 'solar',
    };

    const holder = new THREE.Group();
    root.add(holder);

    // 1. Central Glowing Plasma Sun Core
    const sunCore = new THREE.Mesh(
        new THREE.IcosahedronGeometry(36, 4),
        new THREE.MeshStandardMaterial({
            color: '#f59e0b',
            emissive: '#fb923c',
            emissiveIntensity: 2.1,
            roughness: 0.2,
            metalness: 0.1,
        })
    );
    sunCore.userData.partInfo = { name: 'Lõi Sao Nhiệt Hạch', role: 'Trái tim phát năng lượng HDR trung tâm hệ mặt trời' };
    holder.add(sunCore);

    // 2. Holographic Corona Shell
    const corona = new THREE.Mesh(
        new THREE.IcosahedronGeometry(46, 2),
        new THREE.MeshBasicMaterial({
            color: '#38bdf8',
            wireframe: true,
            transparent: true,
            opacity: 0.42,
            blending: THREE.AdditiveBlending,
        })
    );
    corona.userData.partInfo = { name: 'Màng Trường Hấp Dẫn', role: 'Lưới năng lượng lượng tử bao quanh lõi sao' };
    holder.add(corona);

    // 3. Accretion Disk Ring
    const diskMat = new THREE.MeshPhysicalMaterial({
        color: '#818cf8',
        emissive: '#6366f1',
        emissiveIntensity: 1.4,
        metalness: 0.85,
        roughness: 0.15,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
    });
    const disk = new THREE.Mesh(new THREE.RingGeometry(56, 108, 72, 2), diskMat);
    disk.rotation.x = Math.PI * 0.46;
    disk.userData.partInfo = { name: 'Đĩa Bồi Tụ Plasma', role: 'Vành đai khí nóng quay với tốc độ cực cao' };
    holder.add(disk);

    // 4. Orbiting Planets (with individual part names so user can point & grab each planet!)
    const planets = [
        { name: 'Hành Tinh Băng Thanh (Sao Hải Vương)', role: 'Hành tinh băng khí quyển methane phát quang', r: 11, orbit: 78, speed: 1.1, phase: 0.3, color: '#06b6d4', emissive: '#0284c7', ring: false },
        { name: 'Trái Đất Hologram', role: 'Hành tinh xanh dương trong vùng ở được', r: 13.5, orbit: 108, speed: 0.75, phase: 2.1, color: '#3b82f6', emissive: '#1d4ed8', ring: false },
        { name: 'Sao Hỏa Đỏ Obsidian', role: 'Hành tinh sắt oxit và lõi núi lửa', r: 9.5, orbit: 136, speed: 0.56, phase: 4.0, color: '#f97316', emissive: '#c2410c', ring: false },
        { name: 'Sao Thổ Vành Đai Kép', role: 'Khí khổng lồ với vành đai tinh thể', r: 16, orbit: 170, speed: 0.38, phase: 5.2, color: '#fbbf24', emissive: '#b45309', ring: true },
    ];

    const orbitNodes = [];
    for (const p of planets) {
        const pGroup = new THREE.Mesh(
            new THREE.SphereGeometry(p.r, 32, 32),
            new THREE.MeshPhysicalMaterial({
                color: p.color,
                emissive: p.emissive,
                emissiveIntensity: 0.9,
                roughness: 0.2,
                metalness: 0.55,
                clearcoat: 1.0,
            })
        );
        pGroup.position.set(Math.cos(p.phase) * p.orbit, 0, Math.sin(p.phase) * p.orbit);
        pGroup.userData.partInfo = { name: p.name, role: p.role };
        holder.add(pGroup);

        if (p.ring) {
            const pRing = new THREE.Mesh(
                new THREE.RingGeometry(p.r * 1.35, p.r * 2.15, 48),
                new THREE.MeshBasicMaterial({ color: '#fde68a', side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
            );
            pRing.rotation.x = Math.PI * 0.42;
            pRing.userData.skipDisassemble = true;
            pGroup.add(pRing);
        }

        const track = new THREE.Mesh(
            new THREE.RingGeometry(p.orbit - 0.6, p.orbit + 0.6, 80),
            new THREE.MeshBasicMaterial({ color: '#38bdf8', side: THREE.DoubleSide, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending })
        );
        track.rotation.x = Math.PI / 2;
        track.userData.skipDisassemble = true;
        holder.add(track);

        orbitNodes.push({ mesh: pGroup, orbit: p.orbit, speed: p.speed, phase: p.phase });
    }

    // 5. Soft circular glowing cosmic star dust
    const dustCount = 1600;
    const dustPos = new Float32Array(dustCount * 3);
    const dustCol = new Float32Array(dustCount * 3);
    const c1 = new THREE.Color('#38bdf8');
    const c2 = new THREE.Color('#f472b6');
    for (let i = 0; i < dustCount; i++) {
        const rad = 60 + Math.random() * 145;
        const a = Math.random() * Math.PI * 2;
        dustPos[i * 3] = Math.cos(a) * rad;
        dustPos[i * 3 + 1] = (Math.random() - 0.5) * 34;
        dustPos[i * 3 + 2] = Math.sin(a) * rad;
        const c = c1.clone().lerp(c2, Math.random());
        dustCol[i * 3] = c.r * 1.2;
        dustCol[i * 3 + 1] = c.g * 1.2;
        dustCol[i * 3 + 2] = c.b * 1.2;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(dustCol, 3));
    const dust = new THREE.Points(
        dustGeo,
        new THREE.PointsMaterial({
            size: 11,
            map: getSharedGlowTexture(),
            vertexColors: true,
            transparent: true,
            opacity: 0.88,
            alphaTest: 0.002,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        })
    );
    dust.userData.skipDisassemble = true;
    holder.add(dust);

    root.userData.rig = { sunCore, corona, disk, orbitNodes, dust };
    prepareModelForDisassembly(root);
    return root;
}

function _extractNormalizedStrokes(strokes, canvasW = 1280, canvasH = 720) {
    const out = [];
    const w = Math.max(1, canvasW);
    const h = Math.max(1, canvasH);
    for (const s of strokes || []) {
        const rawPts = Array.isArray(s) ? s : (s?.points || []);
        if (rawPts.length < 2) continue;
        // Detect if points are centered screen-pixels ([-w/2..w/2]) vs already [0..1] normalized
        const isScreenPx = rawPts.some((p) => Math.abs(p.x) > 1.5 || Math.abs(p.y) > 1.5 || p.x < 0 || p.y < 0);
        const pts = rawPts.map((p) =>
            isScreenPx
                ? { x: Math.max(0.02, Math.min(0.98, p.x / w + 0.5)), y: Math.max(0.02, Math.min(0.98, 0.5 - p.y / h)) }
                : { x: p.x, y: p.y }
        );
        out.push({ points: pts, color: s?.color || '#38bdf8' });
    }
    return out;
}

/**
 * Converts hand-drawn air strokes into a SOLID 3D Sculpted Mesh (LatheGeometry + TubeGeometry ribbons)
 * so air sketches look genuinely 3D, metallic/holographic, and explodable!
 */
export function buildSolidSculptureFromStrokes(strokes, canvasW = 1280, canvasH = 720) {
    const normStrokes = _extractNormalizedStrokes(strokes, canvasW, canvasH);
    if (normStrokes.length === 0) return null;

    const root = new THREE.Group();
    root.userData.isProceduralAI = true;
    root.userData.animStyle = 'float';
    root.userData.blueprint = {
        title: 'Điêu Khắc 3D Từ Nét Vẽ Tay',
        summary: 'Chuyển đổi trực tiếp nét vẽ không khí của bạn thành vật thể 3D đặc phát quang — xoay 360°, phân tách & giải thể hạt!',
        category: 'sculpt',
    };

    const holder = new THREE.Group();
    root.add(holder);

    const allPts = [];
    for (const s of normStrokes) {
        for (const pt of s.points) allPts.push(pt);
    }
    if (allPts.length < 3) return null;

    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const p of allPts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const span = Math.max(maxX - minX, maxY - minY, 0.08);
    const scale = 190 / span;

    // 1. Smooth 3D revolved Lathe core generated from first main stroke profile
    const mainPts = normStrokes[0].points;
    const lathePts = [];
    const stride = Math.max(1, Math.floor(mainPts.length / 26));
    for (let i = 0; i < mainPts.length; i += stride) {
        const p = mainPts[i];
        const r = Math.max(8, Math.abs(p.x - cx) * scale);
        const y = -(p.y - cy) * scale;
        lathePts.push(new THREE.Vector2(r, y));
    }
    if (lathePts.length >= 3) {
        const latheGeo = new THREE.LatheGeometry(lathePts, 48);
        latheGeo.computeVertexNormals();
        const latheMat = new THREE.MeshPhysicalMaterial({
            color: '#0ea5e9',
            emissive: '#0284c7',
            emissiveIntensity: 0.75,
            metalness: 0.85,
            roughness: 0.14,
            clearcoat: 1.0,
            iridescence: 0.85,
            transparent: true,
            opacity: 0.86,
            side: THREE.DoubleSide,
        });
        const latheMesh = new THREE.Mesh(latheGeo, latheMat);
        latheMesh.userData.partInfo = {
            name: 'Khối Xoay 3D (Lathe Mesh)',
            role: 'Thân khối đặc 3D dựng trực tiếp từ biên dạng nét vẽ tay',
        };
        holder.add(latheMesh);
    }

    // 2. Smooth 3D Tube Ribbons for every drawn stroke
    normStrokes.forEach((s, idx) => {
        if (s.points.length < 3) return;
        const vecs = s.points.map((p, k) => {
            const t = k / Math.max(1, s.points.length - 1);
            return new THREE.Vector3(
                (p.x - cx) * scale,
                -(p.y - cy) * scale,
                Math.sin(t * Math.PI * 2 + idx) * 28
            );
        });
        const curve = new THREE.CatmullRomCurve3(vecs);
        const tubeGeo = new THREE.TubeGeometry(curve, Math.min(64, vecs.length * 2), 6.5, 12, false);
        const tubeMat = new THREE.MeshStandardMaterial({
            color: s.color || '#38bdf8',
            emissive: s.color || '#00f0ff',
            emissiveIntensity: 1.65,
            metalness: 0.6,
            roughness: 0.2,
        });
        const tube = new THREE.Mesh(tubeGeo, tubeMat);
        tube.userData.partInfo = {
            name: `Dải Năng Lượng Nét #${idx + 1}`,
            role: 'Đường ống 3D phát sáng trích xuất từ chuyển động ngón tay',
        };
        holder.add(tube);
    });

    // 3. Hologram base pedestal ring
    const ped = new THREE.Mesh(
        new THREE.TorusGeometry(95, 2.6, 16, 72),
        new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending })
    );
    ped.rotation.x = Math.PI / 2;
    ped.position.y = -110;
    ped.userData.partInfo = { name: 'Vòng Định Vị Không Gian', role: 'Bệ đỡ hologram chiếu vật thể điêu khắc' };
    holder.add(ped);

    root.userData.rig = { holder };
    prepareModelForDisassembly(root);
    return root;
}

/**
 * Generates Gemini-friendly or offline high-detail parametric blueprints
 * using smooth Lathe / Extrude / Physical PBR materials (never blocky toys).
 */
export function synthesizeOfflineBlueprint(promptText = '', sketchAnalysis = null) {
    const t = promptText.toLowerCase();
    const isGold = /vàng|hoàng kim|gold|titan/.test(t);
    const isSakura = /hồng|sen|hoa|sakura/.test(t);
    const isFire = /lửa|đỏ|fire|inferno/.test(t);

    const primary = isGold ? '#f59e0b' : isSakura ? '#ec4899' : isFire ? '#ef4444' : '#06b6d4';
    const accent = isGold ? '#fef08a' : isSakura ? '#a855f7' : isFire ? '#fb923c' : '#38bdf8';

    // Default sculptural holographic artifact (chalice/crown/crystal spire/sword) built with smooth Lathe + Crystal geometry
    const isSword = /kiếm|đao|trượng|vũ khí|sword/.test(t);
    if (isSword) {
        return {
            title: 'Thần Kiếm Quang Tử Excalibur 3D',
            summary: 'Lưỡi kiếm năng lượng phát quang HDR, chuôi hợp kim khắc rãnh & lõi tinh thể lơ lửng.',
            category: 'weapon',
            animStyle: 'float',
            primaryColor: primary,
            accentColor: accent,
            parts: [
                { name: 'Lưỡi Kiếm Plasma', role: 'Lưỡi cắt năng lượng cao phát sáng Bloom', shape: 'lathe_blade', color: accent, emissive: accent, emissiveIntensity: 1.85, pos: [0, 75, 0], scale: [1, 1, 1] },
                { name: 'Chắn Kiếm Đôi Cánh', role: 'Khung bảo vệ hợp kim titan vát cạnh', shape: 'extrude_wing', color: '#334155', emissive: primary, emissiveIntensity: 0.65, pos: [0, 5, 0], scale: [1, 1, 1] },
                { name: 'Lõi Hồ Quang Trung Tâm', role: 'Viên đá nguồn năng lượng quay quanh trục', shape: 'icosahedron', color: '#ffffff', emissive: accent, emissiveIntensity: 2.2, pos: [0, 6, 0], scale: [14, 14, 14] },
                { name: 'Tay Cầm & Đuôi Kiếm', role: 'Trụ cầm hợp kim mạ chrome phản chiếu IBL', shape: 'lathe_hilt', color: '#1e293b', emissive: primary, emissiveIntensity: 0.4, pos: [0, -58, 0], scale: [1, 1, 1] },
            ],
        };
    }

    const baseTitle = promptText.trim()
        ? `Điêu Khắc 3D: ${promptText.trim()}`
        : 'Tinh Thể Lượng Tử Hologram 3D';

    return {
        title: baseTitle,
        summary: sketchAnalysis?.summary || 'Mô hình 3D PBR + shader phát quang HDR. Dùng 2 bàn tay để phân tách và kéo từng bộ phận.',
        category: 'artifact',
        animStyle: 'float',
        primaryColor: primary,
        accentColor: accent,
        parts: [
            { name: 'Lõi Tinh Thể Đa Diện', role: 'Trung tâm phát ánh sáng nội tại PBR', shape: 'icosahedron', color: accent, emissive: accent, emissiveIntensity: 2.0, pos: [0, 12, 0], scale: [46, 58, 46] },
            { name: 'Khung Xoay Chân Không', role: 'Vỏ lathe khí động học bo cong 360°', shape: 'lathe_vase', color: '#1e293b', emissive: primary, emissiveIntensity: 0.55, pos: [0, -30, 0], scale: [1, 1, 1] },
            { name: 'Vòng Quỹ Đạo Thiên Thể #1', role: 'Vòng trường từ ổn định lõi năng lượng', shape: 'torus', color: primary, emissive: primary, emissiveIntensity: 1.55, pos: [0, 12, 0], rot: [Math.PI * 0.35, 0.25, 0], scale: [86, 86, 86] },
            { name: 'Vòng Quỹ Đạo Thiên Thể #2', role: 'Vành đai thứ cấp quay nghịch pha', shape: 'torus', color: accent, emissive: accent, emissiveIntensity: 1.4, pos: [0, 12, 0], rot: [-Math.PI * 0.35, -0.3, 0], scale: [108, 108, 108] },
        ],
    };
}

function createGeometryForPart(part) {
    const s = part.shape || 'icosahedron';
    if (s === 'lathe_blade') {
        const pts = [
            new THREE.Vector2(2, 0),
            new THREE.Vector2(18, 15),
            new THREE.Vector2(15, 115),
            new THREE.Vector2(0.1, 185),
        ];
        return new THREE.LatheGeometry(pts, 4);
    }
    if (s === 'lathe_hilt') {
        const pts = [
            new THREE.Vector2(16, -24),
            new THREE.Vector2(8, -10),
            new THREE.Vector2(11, 25),
            new THREE.Vector2(14, 52),
            new THREE.Vector2(5, 58),
        ];
        return new THREE.LatheGeometry(pts, 24);
    }
    if (s === 'lathe_vase') {
        const pts = [
            new THREE.Vector2(22, -45),
            new THREE.Vector2(55, -20),
            new THREE.Vector2(62, 10),
            new THREE.Vector2(34, 48),
            new THREE.Vector2(48, 72),
            new THREE.Vector2(26, 72),
        ];
        return new THREE.LatheGeometry(pts, 36);
    }
    if (s === 'extrude_wing') {
        const shape = new THREE.Shape();
        shape.moveTo(-64, 16);
        shape.quadraticCurveTo(-24, -8, 0, -4);
        shape.quadraticCurveTo(24, -8, 64, 16);
        shape.lineTo(36, -12);
        shape.lineTo(0, -18);
        shape.lineTo(-36, -12);
        shape.closePath();
        const geo = new THREE.ExtrudeGeometry(shape, { depth: 10, bevelEnabled: true, bevelThickness: 3, bevelSize: 2.5, bevelSegments: 3 });
        geo.center();
        return geo;
    }
    if (s === 'torus') return new THREE.TorusGeometry(1, 0.08, 16, 72);
    if (s === 'ring') return new THREE.TorusGeometry(1, 0.1, 16, 64);
    if (s === 'torusKnot') return new THREE.TorusKnotGeometry(0.85, 0.24, 64, 12);
    if (s === 'box') return new THREE.BoxGeometry(1.5, 1.5, 1.5);
    if (s === 'sphere') return new THREE.SphereGeometry(1, 32, 32);
    if (s === 'capsule') return new THREE.CapsuleGeometry(0.45, 1.0, 12, 24);
    if (s === 'cylinder') return new THREE.CylinderGeometry(0.85, 1.0, 1.2, 28);
    if (s === 'cone') return new THREE.ConeGeometry(0.9, 1.4, 24);
    if (s === 'octahedron') return new THREE.OctahedronGeometry(1, 1);
    if (s === 'dodecahedron') return new THREE.DodecahedronGeometry(1, 0);
    return new THREE.IcosahedronGeometry(1, 1);
}

export function buildBlueprintGroup(blueprint) {
    const root = new THREE.Group();
    root.userData.isProceduralAI = true;
    root.userData.animStyle = blueprint.animStyle || blueprint.animationStyle || 'float';
    root.userData.blueprint = blueprint;

    const holder = new THREE.Group();
    root.add(holder);

    const parts = Array.isArray(blueprint.parts) ? blueprint.parts : [];
    const ringRefs = [];
    let maxCoordOrScale = 0;

    for (const part of parts) {
        const geo = createGeometryForPart(part);
        const colHex = part.color || blueprint.primaryColor || '#38bdf8';
        const mat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(colHex),
            emissive: new THREE.Color(part.emissive || colHex),
            emissiveIntensity: part.emissiveIntensity !== undefined ? Math.max(0.3, part.emissiveIntensity) : 0.65,
            metalness: part.metalness !== undefined ? Math.min(0.48, Math.max(0, part.metalness)) : 0.25,
            roughness: part.roughness !== undefined ? part.roughness : 0.22,
            clearcoat: 1.0,
            iridescence: 0.55,
            wireframe: Boolean(part.wireframe),
        });
        const mesh = new THREE.Mesh(geo, mat);
        if (Array.isArray(part.pos)) {
            const px = Number(part.pos[0]) || 0;
            const py = Number(part.pos[1]) || 0;
            const pz = Number(part.pos[2]) || 0;
            mesh.position.set(px, py, pz);
            maxCoordOrScale = Math.max(maxCoordOrScale, Math.abs(px), Math.abs(py), Math.abs(pz));
        }
        if (Array.isArray(part.rot)) {
            mesh.rotation.set(Number(part.rot[0]) || 0, Number(part.rot[1]) || 0, Number(part.rot[2]) || 0);
        }
        if (Array.isArray(part.scale)) {
            const safeS = (v) => {
                const n = Number(v);
                return Number.isFinite(n) && Math.abs(n) > 0.01 ? n : 0.2;
            };
            const sx = safeS(part.scale[0] ?? 1);
            const sy = safeS(part.scale[1] ?? 1);
            const sz = safeS(part.scale[2] ?? 1);
            mesh.scale.set(sx, sy, sz);
            maxCoordOrScale = Math.max(maxCoordOrScale, Math.abs(sx), Math.abs(sy), Math.abs(sz));
        }

        mesh.userData.partInfo = {
            name: part.name || 'Linh kiện 3D',
            role: part.role || 'Thành phần điêu khắc bởi AI',
        };
        holder.add(mesh);
        if (part.shape === 'torus' || part.shape === 'ring') ringRefs.push(mesh);
    }

    // Gemini outputs normalized [-2.5..2.5] coordinates; scale & recenter cleanly to world hero units
    if (parts.length > 0 && maxCoordOrScale <= 8) {
        holder.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(holder);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(size.x, size.y, size.z, 0.5);
        const factor = 175 / maxDim;
        holder.scale.setScalar(factor);
        holder.position.sub(center.multiplyScalar(factor));
    }

    // Add soft radial glow orbiting particles on root (NEVER inside scaled holder!)
    const auraCount = 320;
    const auraPos = new Float32Array(auraCount * 3);
    for (let i = 0; i < auraCount; i++) {
        const rad = 105 + Math.random() * 80;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        auraPos[i * 3] = Math.sin(phi) * Math.cos(theta) * rad;
        auraPos[i * 3 + 1] = Math.cos(phi) * rad * 0.85;
        auraPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * rad;
    }
    const auraGeo = new THREE.BufferGeometry();
    auraGeo.setAttribute('position', new THREE.BufferAttribute(auraPos, 3));
    const auraPts = new THREE.Points(
        auraGeo,
        new THREE.PointsMaterial({
            color: new THREE.Color(blueprint.accentColor || '#38bdf8'),
            map: getSharedGlowTexture(),
            size: 12,
            transparent: true,
            opacity: 0.82,
            alphaTest: 0.002,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        })
    );
    auraPts.userData.skipDisassemble = true;
    root.add(auraPts);

    root.userData.rig = { holder, ringRefs, auraPts };
    prepareModelForDisassembly(root);
    return root;
}

export function analyzeStrokes(strokes, canvasW = 1280, canvasH = 720) {
    const norm = _extractNormalizedStrokes(strokes, canvasW, canvasH);
    if (norm.length === 0) {
        return { strokeCount: 0, totalPoints: 0, summary: 'Chưa có nét vẽ tay.' };
    }
    let totalPts = 0;
    let totalLen = 0;
    for (const s of norm) {
        totalPts += s.points.length;
        for (let i = 1; i < s.points.length; i++) {
            totalLen += Math.hypot(s.points[i].x - s.points[i - 1].x, s.points[i].y - s.points[i - 1].y);
        }
    }
    return {
        strokeCount: norm.length,
        totalPoints: totalPts,
        totalLength: totalLen,
        summary: `Phân tích ${norm.length} nét vẽ không gian (${totalPts} điểm tọa độ) thành điêu khắc 3D.`,
    };
}

export function sketchToDataURL(strokes, size = 256, canvasW = 1280, canvasH = 720) {
    const norm = _extractNormalizedStrokes(strokes, canvasW, canvasH);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#050816';
    ctx.fillRect(0, 0, size, size);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of norm) {
        ctx.strokeStyle = s.color || '#38bdf8';
        ctx.lineWidth = Math.max(3, size * 0.02);
        ctx.beginPath();
        s.points.forEach((pt, i) => {
            const x = pt.x * size;
            const y = pt.y * size;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();
    }
    return canvas.toDataURL('image/png');
}

/**
 * Registers all meshes in a model group for uniform scale-aware 3D Exploded View & Individual Part Dragging.
 */
export function prepareModelForDisassembly(rootGroup) {
    if (!rootGroup) return [];
    rootGroup.updateMatrixWorld(true);

    const rootBox = new THREE.Box3().setFromObject(rootGroup);
    const rootCenter = new THREE.Vector3();
    rootBox.getCenter(rootCenter);

    const parts = [];
    let index = 0;
    const tmpBox = new THREE.Box3();
    const partWorldCenter = new THREE.Vector3();
    const parentWorldScale = new THREE.Vector3(1, 1, 1);
    const parentWorldQuatInv = new THREE.Quaternion();

    rootGroup.traverse((obj) => {
        const isPart = obj.isMesh || obj.userData.isGPUParticleLayer || (obj.isLine && obj.userData.partInfo);
        if (!isPart || obj.userData.skipDisassemble) return;
        index += 1;

        tmpBox.setFromObject(obj);
        tmpBox.getCenter(partWorldCenter);

        const dirWorld = partWorldCenter.clone().sub(rootCenter);
        if (dirWorld.lengthSq() < 0.001) {
            const angle = index * 2.39996;
            dirWorld.set(Math.cos(angle), ((index % 3) - 1) * 0.7, Math.sin(angle));
        }
        dirWorld.normalize();

        // Compute offset in mesh.parent local coordinates so inner normalized scales don't multiply explode distance!
        const explodeWorldDist = 115 + (index % 4) * 26;
        if (obj.parent) {
            obj.parent.matrixWorld.decompose(new THREE.Vector3(), parentWorldQuatInv, parentWorldScale);
            parentWorldQuatInv.invert();
        }
        const safeScale = new THREE.Vector3(
            Math.max(0.0001, Math.abs(parentWorldScale.x)),
            Math.max(0.0001, Math.abs(parentWorldScale.y)),
            Math.max(0.0001, Math.abs(parentWorldScale.z))
        );
        const explodeOffsetLocal = dirWorld
            .clone()
            .multiplyScalar(explodeWorldDist)
            .applyQuaternion(parentWorldQuatInv)
            .divide(safeScale);

        const existingInfo = obj.userData.partInfo || {};
        const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;

        obj.userData.partInfo = {
            name: existingInfo.name || obj.name || `Bộ phận #${index}`,
            role: existingInfo.role || 'Linh kiện 3D — chụm tay vào mảnh này để kéo rời tự do',
            baseLocalPos: obj.position.clone(),
            explodeOffset: explodeOffsetLocal,
            manualOffset: new THREE.Vector3(0, 0, 0),
            origEmissive: mat && 'emissiveIntensity' in mat ? mat.emissiveIntensity : 0,
        };
        parts.push(obj);
    });

    rootGroup.userData.explodedParts = parts;
    return parts;
}

export function clearManualOffsets(rootGroup) {
    const parts = rootGroup?.userData?.explodedParts || [];
    for (const mesh of parts) {
        if (mesh.userData.partInfo?.manualOffset) {
            mesh.userData.partInfo.manualOffset.set(0, 0, 0);
        }
    }
}

export function applyExplode(rootGroup, explodeFactor, dt = 0.016) {
    const parts = rootGroup?.userData?.explodedParts || [];
    for (const mesh of parts) {
        const info = mesh.userData.partInfo;
        if (!info) continue;
        if (explodeFactor <= 0.03 && info.manualOffset && info.manualOffset.lengthSq() > 0.00001) {
            info.manualOffset.lerp(new THREE.Vector3(0, 0, 0), Math.min(1, dt * 8));
        }
        mesh.position
            .copy(info.baseLocalPos)
            .addScaledVector(info.explodeOffset, explodeFactor)
            .add(info.manualOffset || new THREE.Vector3());
    }
}

export function updateRigAnimation(rootGroup, elapsed, isExploded = false) {
    const rig = rootGroup?.userData?.rig;
    if (!rig) return;

    if (rig.orbitNodes) {
        rig.sunCore.rotation.y = elapsed * 0.4;
        rig.corona.rotation.y = -elapsed * 0.55;
        rig.corona.rotation.z = elapsed * 0.2;
        rig.disk.rotation.z = elapsed * 0.35;
        rig.dust.rotation.y = elapsed * 0.08;
        if (!isExploded) {
            for (const o of rig.orbitNodes) {
                const a = o.phase + elapsed * o.speed;
                const info = o.mesh.userData.partInfo;
                if (info && info.manualOffset?.lengthSq() < 0.01) {
                    o.mesh.position.set(Math.cos(a) * o.orbit, Math.sin(a * 1.5) * 14, Math.sin(a) * o.orbit);
                    info.baseLocalPos.copy(o.mesh.position);
                }
            }
        }
        return;
    }

    if (rig.ringRefs) {
        rig.ringRefs.forEach((m, idx) => {
            m.rotation.z += 0.012 * (idx % 2 === 0 ? 1 : -1);
            m.rotation.x += 0.006;
        });
    }
    if (rig.auraPts) {
        rig.auraPts.rotation.y = elapsed * 0.16;
    }
}

const _tmpSphere = new THREE.Sphere();
const _tmpVec = new THREE.Vector3();

export function findPartAtScreenPoint(rootGroup, raycaster, ndcVec2, camera, fastOnly = false) {
    if (!rootGroup) return null;
    const parts = rootGroup.userData.explodedParts || [];
    const prevHit = rootGroup.userData.lastHighlightedMesh;
    if (prevHit && prevHit.userData?.partInfo) {
        const prevMat = Array.isArray(prevHit.material) ? prevHit.material[0] : prevHit.material;
        if (prevMat && 'emissiveIntensity' in prevMat) {
            prevMat.emissiveIntensity = prevHit.userData.partInfo.origEmissive;
        }
        rootGroup.userData.lastHighlightedMesh = null;
    }

    raycaster.setFromCamera(ndcVec2, camera);

    if (!fastOnly) {
        // Fast bounding-sphere cull before exact triangle raycast (100x faster on Ferrari/Dragon)
        const candidates = [];
        for (let i = 0; i < parts.length; i++) {
            const m = parts[i];
            if (!m.geometry) continue;
            if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
            _tmpSphere.copy(m.geometry.boundingSphere).applyMatrix4(m.matrixWorld);
            if (raycaster.ray.intersectsSphere(_tmpSphere)) {
                candidates.push(m);
            }
        }
        if (candidates.length > 0) {
            const hits = raycaster.intersectObjects(candidates, false);
            if (hits.length > 0 && hits[0].object.userData.partInfo) {
                const hitMesh = hits[0].object;
                const mat = Array.isArray(hitMesh.material) ? hitMesh.material[0] : hitMesh.material;
                if (mat && 'emissiveIntensity' in mat) mat.emissiveIntensity = 1.65;
                rootGroup.userData.lastHighlightedMesh = hitMesh;
                return { mesh: hitMesh, info: hitMesh.userData.partInfo };
            }
        }
    }

    let closestMesh = null;
    let closestDist = 0.28;
    for (let i = 0; i < parts.length; i++) {
        const mesh = parts[i];
        mesh.getWorldPosition(_tmpVec);
        _tmpVec.project(camera);
        const d = Math.hypot(_tmpVec.x - ndcVec2.x, _tmpVec.y - ndcVec2.y);
        if (d < closestDist) {
            closestDist = d;
            closestMesh = mesh;
        }
    }
    if (closestMesh && closestMesh.userData.partInfo) {
        const mat = Array.isArray(closestMesh.material) ? closestMesh.material[0] : closestMesh.material;
        if (mat && 'emissiveIntensity' in mat) mat.emissiveIntensity = 1.55;
        rootGroup.userData.lastHighlightedMesh = closestMesh;
        return { mesh: closestMesh, info: closestMesh.userData.partInfo };
    }
    return null;
}

export class ParticleDissolver {
    constructor(scene) {
        this.scene = scene;
        this.points = null;
        this.basePositions = null;
        this.velocities = null;
        this.colors = null;
        this.progress = 0;
        this.targetProgress = 0;
    }

    captureFromModel(modelGroup, maxPoints = 6500) {
        this.dispose();
        if (!modelGroup) return;
        modelGroup.updateMatrixWorld(true);

        const meshes = [];
        modelGroup.traverse((obj) => {
            if (obj.isMesh && obj.geometry && obj.geometry.attributes.position && !obj.userData.skipDisassemble) {
                meshes.push(obj);
            }
        });
        if (meshes.length === 0) return;

        let totalVerts = 0;
        for (const m of meshes) totalVerts += m.geometry.attributes.position.count;
        const step = Math.max(1, Math.floor(totalVerts / maxPoints));

        const posArr = [];
        const velArr = [];
        const colArr = [];
        const tmp = new THREE.Vector3();
        const fallbackColor = new THREE.Color('#38bdf8');

        for (const mesh of meshes) {
            const posAttr = mesh.geometry.attributes.position;
            const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
            const c = mat && mat.color ? mat.color : fallbackColor;
            for (let i = 0; i < posAttr.count; i += step) {
                if (typeof mesh.getVertexPosition === 'function') {
                    mesh.getVertexPosition(i, tmp);
                } else {
                    tmp.fromBufferAttribute(posAttr, i);
                }
                tmp.applyMatrix4(mesh.matrixWorld);
                posArr.push(tmp.x, tmp.y, tmp.z);

                const angle = Math.atan2(tmp.z, tmp.x) + (Math.random() - 0.5) * 2.2;
                const speed = 130 + Math.random() * 290;
                velArr.push(
                    Math.cos(angle) * speed,
                    60 + Math.random() * 260,
                    Math.sin(angle) * speed * 0.8
                );
                colArr.push(Math.min(1, c.r + 0.25), Math.min(1, c.g + 0.35), Math.min(1, c.b + 0.45));
            }
        }

        this.basePositions = new Float32Array(posArr);
        this.velocities = new Float32Array(velArr);
        this.colors = new Float32Array(colArr);

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posArr), 3));
        geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));

        const mat = new THREE.PointsMaterial({
            size: 11,
            map: getSharedGlowTexture(),
            vertexColors: true,
            transparent: true,
            opacity: 0,
            alphaTest: 0.002,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });

        this.points = new THREE.Points(geo, mat);
        this.points.visible = false;
        this.scene.add(this.points);
    }

    setDissolved(dissolved) {
        this.targetProgress = dissolved ? 1 : 0;
    }

    update(dt, modelGroup) {
        if (!this.points || !modelGroup) return;
        const speed = 1.4;
        if (Math.abs(this.progress - this.targetProgress) > 0.002) {
            const dir = this.targetProgress > this.progress ? 1 : -1;
            this.progress = Math.max(0, Math.min(1, this.progress + dir * dt * speed));
        } else {
            this.progress = this.targetProgress;
        }

        const p = this.progress;
        this.points.visible = p > 0.01;
        this.points.material.opacity = Math.sin(Math.min(1, p * 1.4) * Math.PI * 0.5) * 0.95;

        const meshOpacity = Math.max(0, 1 - p * 1.65);
        modelGroup.visible = meshOpacity > 0.02;

        if (this.points.visible) {
            const posAttr = this.points.geometry.attributes.position;
            const arr = posAttr.array;
            const count = arr.length / 3;
            const time = performance.now() * 0.001;
            for (let i = 0; i < count; i++) {
                const idx = i * 3;
                const swirl = p * p * 1.8;
                const bx = this.basePositions[idx];
                const by = this.basePositions[idx + 1];
                const bz = this.basePositions[idx + 2];

                const tx = bx + this.velocities[idx] * p + Math.sin(time * 2 + i) * 18 * p;
                const ty = by + this.velocities[idx + 1] * p;
                const tz = bz + this.velocities[idx + 2] * p + Math.cos(time * 2 + i) * 18 * p;

                const cosA = Math.cos(swirl);
                const sinA = Math.sin(swirl);
                arr[idx] = tx * cosA - tz * sinA;
                arr[idx + 1] = ty;
                arr[idx + 2] = tx * sinA + tz * cosA;
            }
            posAttr.needsUpdate = true;
        }
    }

    dispose() {
        if (this.points) {
            this.scene.remove(this.points);
            this.points.geometry.dispose();
            this.points.material.dispose();
            this.points = null;
        }
    }
}
