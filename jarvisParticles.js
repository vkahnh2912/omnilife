import * as THREE from 'three';

function createGlowTexture() {
    const size = 96;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.22, 'rgba(255, 255, 255, 0.92)');
    grad.addColorStop(0.5, 'rgba(180, 235, 255, 0.35)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
}

const COLOR_THEMES = {
    cyan: [new THREE.Color('#67e8f9'), new THREE.Color('#0ea5e9'), new THREE.Color('#6366f1')],
    purple: [new THREE.Color('#38bdf8'), new THREE.Color('#a855f7'), new THREE.Color('#f472b6')],
    gold: [new THREE.Color('#fef08a'), new THREE.Color('#f59e0b'), new THREE.Color('#ef4444')],
    fire: [new THREE.Color('#fff7ed'), new THREE.Color('#fb923c'), new THREE.Color('#dc2626')],
    inferno: [new THREE.Color('#fff7ed'), new THREE.Color('#fb923c'), new THREE.Color('#dc2626')],
    emerald: [new THREE.Color('#a7f3d0'), new THREE.Color('#10b981'), new THREE.Color('#06b6d4')],
    sakura: [new THREE.Color('#fbcfe8'), new THREE.Color('#f472b6'), new THREE.Color('#c084fc')],
};

export const JARVIS_SHAPE_INFO = {
    galaxy: {
        title: 'Thiên Hà Xoắn Ốc',
        summary: 'Đưa 2 bàn tay để thu phóng & bung nổ ngân hà; nắm tay để hút vật chất; chạm ngón trỏ để rẽ sóng các vì sao.',
        theme: 'purple',
    },
    saturn: {
        title: 'Hành Tinh Sao Thổ Hologram',
        summary: 'Quần thể vành đai thiên thạch quay quanh lõi năng lượng phát sáng — xoay bằng 1 nắm tay.',
        theme: 'gold',
    },
    reactor: {
        title: 'Lò Phản Ứng Hồ Quang (Iron Man)',
        summary: 'Cấu trúc lõi năng lượng 3 tầng đồng tâm kết hợp lá chắn lượng tử 3D.',
        theme: 'purple',
    },
    vortex: {
        title: 'Hố Đen Xoáy Lượng Tử 3D',
        summary: 'Các hạt ánh sáng xoáy từ lõi ra vành chân trời sự kiện.',
        theme: 'purple',
    },
    mobius: {
        title: 'Dải Mobius Tô-pô Vô Cực 3D',
        summary: 'Dải băng xoắn vô cực 1 mặt với trường hạt phát quang chuyển sắc qua kính quang sai.',
        theme: 'emerald',
    },
    holopalm: {
        title: 'Hạt Đuổi Bàn Tay Lò Xo (HoloPalm)',
        summary: 'Bật cử chỉ tay để các hạt ánh sáng bám theo từng khớp ngón tay.',
        theme: 'purple',
    },
    noel: {
        title: 'Cây Thông Noel & Tuyết Rơi 3D',
        summary: 'Hiệu ứng lễ hội mùa đông với cây thông xoắn 3D, ngôi sao vàng và tuyết rơi.',
        theme: 'emerald',
    },
    dna: {
        title: 'Chuỗi Xoắn Kép DNA Sinh Học',
        summary: 'Mô phỏng liên kết cặp bazơ phát quang 3D xoay quanh trục xoắn lượng tử.',
        theme: 'emerald',
    },
    heart: {
        title: 'Trái Tim Lượng Tử Đập Nhịp',
        summary: 'Trái tim 3D tạo từ các hạt ánh sáng đập theo nhịp.',
        theme: 'sakura',
    },
    lotus: {
        title: 'Đóa Sen Nở Ánh Sáng 3D',
        summary: 'Đóa sen nhiều lớp cánh phát sáng xòe nở trong không gian sâu.',
        theme: 'sakura',
    },
    phoenix: {
        title: 'Phượng Hoàng Lửa Tái Sinh',
        summary: 'Đôi cánh phượng hoàng vỗ nhịp rực cháy bằng nghìn hạt năng lượng.',
        theme: 'inferno',
    },
};

export class JarvisUniverse {
    constructor(scene, screenToWorldAtZ, count) {
        this.scene = scene;
        this.screenToWorldAtZ = screenToWorldAtZ;
        this.count = count;
        this.group = new THREE.Group();
        this.group.visible = false;
        this.scene.add(this.group);

        this.currentShape = 'galaxy';
        this.currentTheme = 'purple';
        this._invGroupMat = new THREE.Matrix4();
        this.repelPositions = Array.from({ length: 2 }, () => new THREE.Vector3());
        this.palmPositions = Array.from({ length: 42 }, () => new THREE.Vector3());
        this._colorFramesRemaining = 120;

        this.positions = new Float32Array(this.count * 3);
        this.targets = new Float32Array(this.count * 3);
        this.velocities = new Float32Array(this.count * 3);
        this.colors = new Float32Array(this.count * 3);
        this.targetColors = new Float32Array(this.count * 3);
        this.randomSeeds = new Float32Array(this.count);

        for (let i = 0; i < this.count; i++) {
            this.randomSeeds[i] = Math.random();
            this.positions[i * 3] = (Math.random() - 0.5) * 900;
            this.positions[i * 3 + 1] = (Math.random() - 0.5) * 700;
            this.positions[i * 3 + 2] = (Math.random() - 0.5) * 700;
        }

        this.geometry = new THREE.BufferGeometry();
        this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
        this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));

        this.glowTexture = createGlowTexture();
        const mat = new THREE.PointsMaterial({
            size: 9.2,
            sizeAttenuation: true,
            map: this.glowTexture,
            vertexColors: true,
            transparent: true,
            opacity: 0.96,
            alphaTest: 0.002,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });

        this.points = new THREE.Points(this.geometry, mat);
        this.points.frustumCulled = false;
        this.group.add(this.points);

        this.starfield = this._createStarfield();
        this.group.add(this.starfield);

        this.palmHudA = this._createPalmHud('#38bdf8');
        this.palmHudB = this._createPalmHud('#f472b6');
        this.group.add(this.palmHudA);
        this.group.add(this.palmHudB);

        this.targetScale = 1.0;
        this.currentScale = 1.0;
        this.explodeAmount = 0;
        this.targetExplode = 0;
        this.implodeAmount = 0;
        this.initialTwoHandDist = null;
        this.initialTwoHandScale = 1.0;
        this.prevFistPos = null;
        this.handVelX = 0.2;
        this.handVelY = 0.04;

        this.morphTo('galaxy', 'purple');
    }

    _createStarfield() {
        const starCount = Math.round(this.count / 7);
        const pos = new Float32Array(starCount * 3);
        const col = new Float32Array(starCount * 3);
        const c1 = new THREE.Color('#93c5fd');
        const c2 = new THREE.Color('#e879f9');
        for (let i = 0; i < starCount; i++) {
            pos[i * 3] = (Math.random() - 0.5) * 2600;
            pos[i * 3 + 1] = (Math.random() - 0.5) * 1800;
            pos[i * 3 + 2] = -320 - Math.random() * 1400;
            const mixC = c1.clone().lerp(c2, Math.random());
            col[i * 3] = mixC.r;
            col[i * 3 + 1] = mixC.g;
            col[i * 3 + 2] = mixC.b;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        const mat = new THREE.PointsMaterial({
            size: 10,
            map: this.glowTexture,
            vertexColors: true,
            transparent: true,
            opacity: 0.78,
            alphaTest: 0.002,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });
        return new THREE.Points(geo, mat);
    }

    _createPalmHud(hexColor) {
        const g = new THREE.Group();
        const ring1 = new THREE.Mesh(
            new THREE.RingGeometry(28, 33, 40),
            new THREE.MeshBasicMaterial({ color: hexColor, side: THREE.DoubleSide, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending })
        );
        const ring2 = new THREE.Mesh(
            new THREE.RingGeometry(42, 45, 36),
            new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending })
        );
        g.add(ring1, ring2);
        g.visible = false;
        return g;
    }

    setVisible(visible) {
        this.group.visible = visible;
        if (!visible) {
            this.palmHudA.visible = false;
            this.palmHudB.visible = false;
        }
    }

    morphTo(shapeName = 'galaxy', themeName = null) {
        this._colorFramesRemaining = 110;
        const shape = JARVIS_SHAPE_INFO[shapeName] ? shapeName : 'galaxy';
        this.currentShape = shape;
        const themeKey = themeName || JARVIS_SHAPE_INFO[shape].theme || 'purple';
        this.currentTheme = COLOR_THEMES[themeKey] ? themeKey : 'purple';
        const palette = COLOR_THEMES[this.currentTheme];

        const n = this.count;
        const tArr = this.targets;
        const cArr = this.targetColors;
        const tmpColor = new THREE.Color();

        for (let i = 0; i < n; i++) {
            let x = 0;
            let y = 0;
            let z = 0;
            let mixT = (i % 1000) / 1000;
            const r1 = this.randomSeeds[i];
            const r2 = ((i * 7919) % 10000) / 10000;
            const r3 = ((i * 104729) % 10000) / 10000;

            if (shape === 'galaxy') {
                const arms = 4;
                const radius = Math.pow(r1, 0.72) * 320;
                const branchAngle = ((i % arms) / arms) * Math.PI * 2;
                const spinAngle = radius * 0.014;
                const scatter = (1 - radius / 350) * 38 + 8;
                const rx = (r2 - 0.5) * scatter;
                const ry = (r3 - 0.5) * scatter * 0.45;
                const rz = (((i * 313) % 100) / 100 - 0.5) * scatter;
                x = Math.cos(branchAngle + spinAngle) * radius + rx;
                y = ry;
                z = Math.sin(branchAngle + spinAngle) * radius + rz;
                mixT = Math.min(1, radius / 320);
            } else if (shape === 'saturn') {
                if (i < n * 0.45) {
                    const phi = Math.acos(2 * r1 - 1);
                    const theta = r2 * Math.PI * 2;
                    const rad = 115 * (0.94 + r3 * 0.08);
                    x = rad * Math.sin(phi) * Math.cos(theta);
                    y = rad * Math.cos(phi);
                    z = rad * Math.sin(phi) * Math.sin(theta);
                    mixT = 0.15 + Math.abs(Math.cos(phi)) * 0.4;
                } else {
                    const ringBand = i % 2 === 0 ? 175 + r1 * 85 : 275 + r1 * 65;
                    const a = r2 * Math.PI * 2;
                    const px = Math.cos(a) * ringBand;
                    const pz = Math.sin(a) * ringBand;
                    const py = (r3 - 0.5) * 10;
                    const tilt = 0.44;
                    x = px;
                    y = py * Math.cos(tilt) - pz * Math.sin(tilt);
                    z = py * Math.sin(tilt) + pz * Math.cos(tilt);
                    mixT = 0.55 + r1 * 0.45;
                }
            } else if (shape === 'reactor') {
                if (i < n * 0.25) {
                    const phi = Math.acos(2 * r1 - 1);
                    const theta = r2 * Math.PI * 2;
                    const rad = 62 * Math.cbrt(r3);
                    x = rad * Math.sin(phi) * Math.cos(theta);
                    y = rad * Math.cos(phi);
                    z = rad * Math.sin(phi) * Math.sin(theta);
                    mixT = 0.05;
                } else if (i < n * 0.65) {
                    const ringIdx = i % 3;
                    const a = r1 * Math.PI * 2;
                    const rad = 135 + ringIdx * 48 + (r2 - 0.5) * 14;
                    const thickness = (r3 - 0.5) * 16;
                    if (ringIdx === 0) { x = Math.cos(a) * rad; y = Math.sin(a) * rad; z = thickness; }
                    else if (ringIdx === 1) { x = Math.cos(a) * rad; y = thickness; z = Math.sin(a) * rad; }
                    else { x = thickness; y = Math.cos(a) * rad; z = Math.sin(a) * rad; }
                    mixT = 0.35 + ringIdx * 0.2;
                } else {
                    const phi = Math.acos(2 * r1 - 1);
                    const theta = r2 * Math.PI * 2;
                    const rad = 265 + (r3 - 0.5) * 14;
                    x = rad * Math.sin(phi) * Math.cos(theta);
                    y = rad * Math.cos(phi);
                    z = rad * Math.sin(phi) * Math.sin(theta);
                    mixT = 0.9;
                }
            } else if (shape === 'vortex') {
                // Parametric spiral accretion funnel & event horizon field
                const height = 380;
                const maxR = 260;
                const minR = 26;
                const turns = 5.5;
                const hPos = r1;
                const rad = minR + (maxR - minR) * Math.pow(hPos, 1.35) + (r3 - 0.5) * 16;
                const angle = turns * Math.PI * 2 * (1 - hPos) + i * 0.06;
                x = Math.cos(angle) * rad;
                y = (hPos - 0.5) * height;
                z = Math.sin(angle) * rad;
                mixT = hPos;
            } else if (shape === 'mobius') {
                // Non-orientable Mobius ribbon parametric surface
                const majorR = 195;
                const stripW = 86;
                const steps = Math.ceil(Math.sqrt(n));
                const u = (i % steps) / steps;
                const v = (Math.floor(i / steps) / (n / steps)) - 0.5;
                const theta = u * Math.PI * 2;
                const rx = (majorR + stripW * v * Math.cos(theta * 0.5)) * Math.cos(theta);
                const ry = (majorR + stripW * v * Math.cos(theta * 0.5)) * Math.sin(theta);
                const rz = stripW * v * Math.sin(theta * 0.5);
                x = rx;
                y = ry * 0.88;
                z = rz * 1.4;
                mixT = u;
            } else if (shape === 'holopalm') {
                // Idle fallback formation (golden sphere nebula until live hands feed landmarks!)
                const phi = Math.acos(1 - 2 * (i / n));
                const theta = Math.PI * 2 * i * 0.6180339;
                const rad = 165 + Math.sin(i * 0.05) * 18;
                x = Math.sin(phi) * Math.cos(theta) * rad;
                y = Math.cos(phi) * rad;
                z = Math.sin(phi) * Math.sin(theta) * rad;
                mixT = (i % 500) / 500;
            } else if (shape === 'noel') {
                // Volumetric 3D holiday pine cone spiral with falling snow particles
                if (i < n * 0.07) {
                    // Glowing 3D Star at tree top
                    const a = r1 * Math.PI * 2;
                    const spike = 26 * (0.45 + 0.55 * Math.pow(Math.abs(Math.cos(a * 2.5)), 2));
                    x = Math.cos(a) * spike * r2;
                    y = 228 + Math.sin(a) * spike * r2;
                    z = (r3 - 0.5) * 18;
                    mixT = 0.0;
                } else if (i < n * 0.80) {
                    // Layered Conical Christmas Tree with golden ribbon spiral
                    const t = Math.pow(r1, 0.78);
                    const coneY = 205 - t * 380;
                    const maxR = t * 175 + 8;
                    const isRibbon = i % 5 === 0;
                    const angle = t * Math.PI * 24 + (isRibbon ? 0 : (r2 - 0.5) * Math.PI * 2);
                    const rad = isRibbon ? maxR * 1.04 : maxR * (0.55 + r3 * 0.45);
                    x = Math.cos(angle) * rad;
                    y = coneY + (isRibbon ? 0 : (r3 - 0.5) * 12);
                    z = Math.sin(angle) * rad;
                    mixT = isRibbon ? 0.95 : 0.45 + t * 0.35;
                } else {
                    // Floating snowflakes / confetti halo
                    x = (r1 - 0.5) * 560;
                    y = (r2 - 0.5) * 440;
                    z = (r3 - 0.5) * 440;
                    mixT = 0.15;
                }
            } else if (shape === 'dna') {
                const strand = i % 3;
                const t = (i / n) * Math.PI * 10 - Math.PI * 5;
                const yy = (i / n - 0.5) * 390;
                if (strand === 0 || strand === 1) {
                    const phase = strand * Math.PI;
                    x = Math.cos(t + phase) * 95 + (r2 - 0.5) * 12;
                    y = yy;
                    z = Math.sin(t + phase) * 95 + (r3 - 0.5) * 12;
                    mixT = strand * 0.5;
                } else {
                    const bridgeT = Math.floor((i / n) * 42) / 42;
                    const bt = bridgeT * Math.PI * 10 - Math.PI * 5;
                    const s = r1 * 2 - 1;
                    x = Math.cos(bt) * 95 * s;
                    y = (bridgeT - 0.5) * 390;
                    z = Math.sin(bt) * 95 * s;
                    mixT = 0.85;
                }
            } else if (shape === 'heart') {
                const t = r1 * Math.PI * 2;
                const shell = 0.72 + Math.cbrt(r2) * 0.32;
                const hx = 16 * Math.pow(Math.sin(t), 3);
                const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
                const hz = (r3 - 0.5) * 8.5 * Math.sin(t * 0.5 + 0.7);
                x = hx * 11.5 * shell;
                y = hy * 11.5 * shell + 16;
                z = hz * 11.5 * shell;
                mixT = (Math.sin(t) + 1) * 0.5;
            } else if (shape === 'lotus') {
                const petalLayer = i % 3;
                const petalCount = petalLayer === 0 ? 6 : petalLayer === 1 ? 10 : 14;
                const pIdx = i % petalCount;
                const u = r1;
                const v = (r2 - 0.5) * 2;
                const baseAngle = (pIdx / petalCount) * Math.PI * 2 + petalLayer * 0.25;
                const tiltOut = 0.38 + petalLayer * 0.36;
                const len = 140 + petalLayer * 52;
                const width = Math.sin(u * Math.PI) * (36 + petalLayer * 10);
                const px = v * width;
                const py = u * len * Math.cos(tiltOut) - Math.pow(u, 2) * 22;
                const pz = u * len * Math.sin(tiltOut);
                x = px * Math.cos(baseAngle) - pz * Math.sin(baseAngle);
                y = py - 55;
                z = px * Math.sin(baseAngle) + pz * Math.cos(baseAngle);
                mixT = u * 0.75 + petalLayer * 0.12;
            } else if (shape === 'phoenix') {
                const part = i / n;
                if (part < 0.22) {
                    const u = (part / 0.22) * 2 - 1;
                    x = (r2 - 0.5) * (24 * (1 - Math.abs(u) * 0.6));
                    y = u * 165 + (r3 - 0.5) * 18;
                    z = Math.sin(u * Math.PI) * 32;
                    mixT = 0.1;
                } else if (part < 0.85) {
                    const side = i % 2 === 0 ? 1 : -1;
                    const u = r1;
                    const span = u * 310;
                    const chord = Math.sin(u * Math.PI) * 135 * (r2 - 0.25);
                    x = side * (22 + span);
                    y = Math.sin(u * Math.PI * 0.85) * 105 + chord * 0.55;
                    z = Math.cos(u * 2.5) * 45 + (r3 - 0.5) * 25;
                    mixT = 0.25 + u * 0.75;
                } else {
                    const t = r1;
                    x = Math.sin(t * 9) * (35 + t * 55) + (r2 - 0.5) * 22;
                    y = -110 - t * 185;
                    z = Math.cos(t * 7) * 30;
                    mixT = 0.5 + t * 0.5;
                }
            }

            tArr[i * 3] = x;
            tArr[i * 3 + 1] = y;
            tArr[i * 3 + 2] = z;

            // Theme colors (for Noel shape, override with vibrant Christmas gold/green/red!)
            if (shape === 'noel' && themeName === null) {
                if (i < n * 0.07) {
                    tmpColor.set('#fef08a');
                } else if (i < n * 0.80) {
                    tmpColor.set(i % 5 === 0 ? '#fbbf24' : i % 13 === 0 ? '#ef4444' : '#10b981');
                } else {
                    tmpColor.set('#e0f2fe');
                }
            } else {
                if (mixT < 0.5) {
                    tmpColor.copy(palette[0]).lerp(palette[1], mixT * 2);
                } else {
                    tmpColor.copy(palette[1]).lerp(palette[2], (mixT - 0.5) * 2);
                }
            }
            // Slight HDR boost so UnrealBloomPass makes core particles glow brilliantly
            cArr[i * 3] = tmpColor.r * 1.15;
            cArr[i * 3 + 1] = tmpColor.g * 1.15;
            cArr[i * 3 + 2] = tmpColor.b * 1.15;
        }
    }

    update(dt, elapsed, hands, viewW = 1280, viewH = 720) {
        if (!this.group.visible) return;

        const detectedHands = [];
        for (let i = 0; i < (hands?.length || 0); i++) {
            const h = hands[i];
            if (h && h.landmarks && h.landmarks.length >= 21) detectedHands.push(h);
        }

        const getPalmNorm = (h) => ({
            x: 1 - h.landmarks[9].x,
            y: h.landmarks[9].y,
        });

        this.targetExplode = 0;
        let handForceImplode = 0;
        const repulsors = [];

        if (detectedHands.length >= 2) {
            const h0 = detectedHands[0];
            const h1 = detectedHands[1];
            const p0 = getPalmNorm(h0);
            const p1 = getPalmNorm(h1);
            const dist = Math.hypot(p0.x - p1.x, p0.y - p1.y);

            if (this.initialTwoHandDist === null) {
                this.initialTwoHandDist = Math.max(0.06, dist);
                this.initialTwoHandScale = this.targetScale;
            }
            const ratio = dist / this.initialTwoHandDist;
            this.targetScale = Math.max(0.45, Math.min(2.2, this.initialTwoHandScale * ratio));

            if (!h0.isPinching && !h0.isFist && !h1.isPinching && !h1.isFist && dist > 0.36) {
                this.targetExplode = Math.min(1.6, (dist - 0.36) * 3.8);
            }
            if (this.screenToWorldAtZ && h0.anchorPos && h1.anchorPos) {
                const w0 = this.screenToWorldAtZ(h0.anchorPos.x, h0.anchorPos.y, 40, this.repelPositions[0]);
                const w1 = this.screenToWorldAtZ(h1.anchorPos.x, h1.anchorPos.y, 40, this.repelPositions[1]);
                this.palmHudA.position.copy(w0);
                this.palmHudB.position.copy(w1);
                this.palmHudA.visible = true;
                this.palmHudB.visible = true;
                repulsors.push(w0, w1);
            }
            this.prevFistPos = null;
        } else if (detectedHands.length === 1) {
            this.initialTwoHandDist = null;
            this.palmHudB.visible = false;
            const h0 = detectedHands[0];
            const p0 = getPalmNorm(h0);

            if (this.screenToWorldAtZ && h0.anchorPos) {
                const w0 = this.screenToWorldAtZ(h0.anchorPos.x, h0.anchorPos.y, 40, this.repelPositions[0]);
                this.palmHudA.position.copy(w0);
                this.palmHudA.visible = true;
                repulsors.push(w0);
                if (h0.indexTipScreen) {
                    repulsors.push(this.screenToWorldAtZ(h0.indexTipScreen.x, h0.indexTipScreen.y, 40, this.repelPositions[1]));
                }
            }

            if (h0.isFist) {
                if (this.prevFistPos) {
                    const mdx = p0.x - this.prevFistPos.x;
                    const mdy = p0.y - this.prevFistPos.y;
                    this.group.rotation.y += mdx * 5.2;
                    this.group.rotation.x += mdy * 4.2;
                    this.handVelY = Math.max(-1.2, Math.min(1.2, mdx * 9));
                    this.handVelX = Math.max(-0.8, Math.min(0.8, mdy * 6));
                }
                this.prevFistPos = p0;
                handForceImplode = 0.25;
            } else {
                this.prevFistPos = null;
                const targetYaw = (p0.x - 0.5) * 1.45;
                const targetPitch = (0.5 - p0.y) * 0.95;
                this.group.rotation.y += (targetYaw - this.group.rotation.y) * Math.min(1, dt * 4.5);
                this.group.rotation.x += (targetPitch - this.group.rotation.x) * Math.min(1, dt * 4.5);
            }
        } else {
            this.initialTwoHandDist = null;
            this.prevFistPos = null;
            this.palmHudA.visible = false;
            this.palmHudB.visible = false;
            this.group.rotation.y += this.handVelY * dt * 0.85;
        }

        if (this.palmHudA.visible) {
            this.palmHudA.rotation.z = elapsed * 2.2;
            this.palmHudA.children[1].rotation.z = -elapsed * 3.1;
        }
        if (this.palmHudB.visible) {
            this.palmHudB.rotation.z = -elapsed * 2.4;
            this.palmHudB.children[1].rotation.z = elapsed * 3.0;
        }

        if (repulsors.length) {
            this.group.updateWorldMatrix(true, false);
            this._invGroupMat.copy(this.group.matrixWorld).invert();
            for (const position of repulsors) position.applyMatrix4(this._invGroupMat);
        }

        // Map live hand landmarks cleanly to viewport screen-pixel space for 'holopalm'
        let palmTargetCount = 0;
        if (this.currentShape === 'holopalm' && detectedHands.length > 0 && this.screenToWorldAtZ) {
            for (const h of detectedHands) {
                for (let k = 0; k < h.landmarks.length; k++) {
                    const lm = h.landmarks[k];
                    const sx = (0.5 - lm.x) * viewW;
                    const sy = (0.5 - lm.y) * viewH;
                    const wp = this.screenToWorldAtZ(sx, sy, -lm.z * 320, this.palmPositions[palmTargetCount++]);
                    wp.applyMatrix4(this._invGroupMat);
                }
            }
        }

        this.explodeAmount += (this.targetExplode - this.explodeAmount) * Math.min(1, dt * 5.0);
        this.implodeAmount += (handForceImplode - this.implodeAmount) * Math.min(1, dt * 5.0);
        this.currentScale += (this.targetScale - this.currentScale) * Math.min(1, dt * 6);

        const beat = this.currentShape === 'heart' ? (1 + Math.pow(Math.max(0, Math.sin(elapsed * 4.5)), 6) * 0.14) : 1.0;
        const scale = this.currentScale * beat * (1 - this.implodeAmount * 0.45);
        const lerpRate = Math.min(1, dt * 5.2);
        const colorRate = Math.min(1, dt * 3.8);
        const updateColorsNow = this._colorFramesRemaining > 0;
        if (updateColorsNow) this._colorFramesRemaining--;
        const expFactor = 1 + this.explodeAmount * 1.45;
        const isPhoenix = this.currentShape === 'phoenix';
        const isVortex = this.currentShape === 'vortex';
        const isNoelSnow = this.currentShape === 'noel';
        const wingFlap = isPhoenix ? Math.sin(elapsed * 4.2) * 35 : 0;
        const wingDepth = isPhoenix ? Math.cos(elapsed * 4.2) * 18 : 0;

        const pos = this.positions;
        const tar = this.targets;
        const vel = this.velocities;
        const col = this.colors;
        const tCol = this.targetColors;
        const n = this.count;

        for (let i = 0; i < n; i++) {
            const idx = i * 3;
            let tx, ty, tz;

            if (palmTargetCount) {
                const pt = this.palmPositions[i % palmTargetCount];
                const jitterAngle = i * 1.618 + elapsed * 3.0;
                const jitterR = 7 + (i % 7) * 2.2;
                tx = pt.x + Math.cos(jitterAngle) * jitterR;
                ty = pt.y + Math.sin(jitterAngle) * jitterR;
                tz = pt.z + Math.cos(jitterAngle * 0.7) * jitterR;

                vel[idx] = (vel[idx] + (tx - pos[idx]) * 0.09) * 0.78;
                vel[idx + 1] = (vel[idx + 1] + (ty - pos[idx + 1]) * 0.09) * 0.78;
                vel[idx + 2] = (vel[idx + 2] + (tz - pos[idx + 2]) * 0.09) * 0.78;
                pos[idx] += vel[idx];
                pos[idx + 1] += vel[idx + 1];
                pos[idx + 2] += vel[idx + 2];
            } else {
                tx = tar[idx] * scale * expFactor;
                ty = tar[idx + 1] * scale * expFactor;
                tz = tar[idx + 2] * scale * expFactor;

                if (isPhoenix && Math.abs(tar[idx]) > 30) {
                    const spanRatio = Math.min(1, Math.abs(tar[idx]) / 300);
                    ty += wingFlap * spanRatio;
                    tz += wingDepth * spanRatio;
                } else if (isVortex) {
                    const spin = elapsed * (1.4 - Math.min(1, (tar[idx + 1] + 200) / 400) * 0.9);
                    const c = Math.cos(spin * 0.35);
                    const s = Math.sin(spin * 0.35);
                    const rx = tx * c - tz * s;
                    const rz = tx * s + tz * c;
                    tx = rx;
                    tz = rz;
                } else if (isNoelSnow && i >= n * 0.80) {
                    ty = ((ty + 220 - elapsed * (22 + (i % 9) * 3)) % 440 + 440) % 440 - 220;
                    tx += Math.sin(elapsed * 1.4 + i) * 18;
                }

                if (this.explodeAmount > 0.08) {
                    const noiseAngle = elapsed * 2.5 + i * 0.05;
                    tx += Math.cos(noiseAngle) * this.explodeAmount * 45;
                    ty += Math.sin(noiseAngle * 1.1) * this.explodeAmount * 45;
                }

                for (let r = 0; r < repulsors.length; r++) {
                    const rp = repulsors[r];
                    const rdx = pos[idx] - rp.x;
                    const rdy = pos[idx + 1] - rp.y;
                    const rdz = pos[idx + 2] - rp.z;
                    const dSq = rdx * rdx + rdy * rdy + rdz * rdz;
                    if (dSq > 1 && dSq < 8800) {
                        const d = Math.sqrt(dSq);
                        const push = ((94 - d) / 94) * 28;
                        tx += (rdx / d) * push;
                        ty += (rdy / d) * push;
                        tz += (rdz / d) * push;
                    }
                }

                pos[idx] += (tx - pos[idx]) * lerpRate;
                pos[idx + 1] += (ty - pos[idx + 1]) * lerpRate;
                pos[idx + 2] += (tz - pos[idx + 2]) * lerpRate;
            }

            if (updateColorsNow) {
                col[idx] += (tCol[idx] - col[idx]) * colorRate;
                col[idx + 1] += (tCol[idx + 1] - col[idx + 1]) * colorRate;
                col[idx + 2] += (tCol[idx + 2] - col[idx + 2]) * colorRate;
            }
        }

        this.geometry.attributes.position.needsUpdate = true;
        if (updateColorsNow) {
            this.geometry.attributes.color.needsUpdate = true;
        }
        this.starfield.rotation.y = elapsed * 0.015;
    }

    dispose() {
        this.geometry.dispose();
        this.points.material.dispose();
        this.glowTexture.dispose();
        this.starfield.geometry.dispose();
        this.starfield.material.dispose();
    }
}
