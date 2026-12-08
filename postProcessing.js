import * as THREE from 'three';
import { EffectComposer } from 'three/examples/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/examples/postprocessing/Pass.js';
import { RoomEnvironment } from 'three/examples/environments/RoomEnvironment.js';
import { buildPointCloudOverlayFromGroup } from './glslArtEngine.js';

/**
 * Chromatic Aberration optical lens shader
 * Creates crisp Iron-Man holographic optical lens fringing on bright 3D geometry & particles.
 */
export const ChromaticAberrationShader = {
    uniforms: {
        tDiffuse: { value: null },
        resolution: { value: new THREE.Vector2(1280, 720) },
        strength: { value: 0.0016 },
    },
    vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 resolution;
        uniform float strength;
        varying vec2 vUv;

        void main() {
            vec2 dir = vUv - vec2(0.5);
            float dist = length(dir);
            vec2 offset = dir * dist * strength * 2.2;

            vec4 centerSample = texture2D(tDiffuse, vUv);
            float r = texture2D(tDiffuse, vUv + offset).r;
            float g = centerSample.g;
            float b = texture2D(tDiffuse, vUv - offset).b;

            gl_FragColor = vec4(r, g, b, centerSample.a);
        }
    `,
};

const CopyAlphaShader = {
    uniforms: {
        tDiffuse: { value: null },
    },
    vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        varying vec2 vUv;
        void main() {
            gl_FragColor = texture2D(tDiffuse, vUv);
        }
    `,
};

class SaveBasePass extends Pass {
    constructor(baseRT) {
        super();
        this.baseRT = baseRT;
        this.needsSwap = false;
        this.material = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.clone(CopyAlphaShader.uniforms),
            vertexShader: CopyAlphaShader.vertexShader,
            fragmentShader: CopyAlphaShader.fragmentShader,
            blending: THREE.NoBlending,
            depthTest: false,
            depthWrite: false,
        });
        this.fsQuad = new FullScreenQuad(this.material);
    }

    render(renderer, writeBuffer, readBuffer) {
        this.material.uniforms.tDiffuse.value = readBuffer.texture;
        const prevTarget = renderer.getRenderTarget();
        renderer.setRenderTarget(this.baseRT);
        renderer.clear();
        this.fsQuad.render(renderer);
        renderer.setRenderTarget(prevTarget);
    }

    dispose() {
        this.material.dispose();
        this.fsQuad.dispose();
    }
}

const BackdropCompositeShader = {
    uniforms: {
        tDiffuse: { value: null },
        tBase: { value: null },
        tWebcam: { value: null },
        uHasWebcam: { value: 0.0 },
        uVideoAspect: { value: 16 / 9 },
        uCanvasAspect: { value: 16 / 9 },
        uWebcamDim: { value: 0.90 },
        uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tBase;
        uniform sampler2D tWebcam;
        uniform float uHasWebcam;
        uniform float uVideoAspect;
        uniform float uCanvasAspect;
        uniform float uWebcamDim;
        uniform float uTime;
        varying vec2 vUv;

        void main() {
            vec4 baseSample = texture2D(tBase, vUv);
            vec3 fx3d = texture2D(tDiffuse, vUv).rgb;
            float cover = clamp(baseSample.a, 0.0, 1.0);

            vec3 bg;
            if (uHasWebcam > 0.5) {
                float s = uVideoAspect / max(0.01, uCanvasAspect);
                vec2 vidUv = vUv;
                if (s > 1.0) {
                    vidUv.x = (vUv.x - 0.5) / s + 0.5;
                } else {
                    vidUv.y = (vUv.y - 0.5) * s + 0.5;
                }
                vidUv.x = 1.0 - vidUv.x;
                vidUv = clamp(vidUv, 0.0, 1.0);
                bg = texture2D(tWebcam, vidUv).rgb * uWebcamDim;
            } else {
                vec2 p = vUv - vec2(0.5);
                float radial = 1.0 - smoothstep(0.0, 0.85, length(p));
                vec3 deep = vec3(0.015, 0.025, 0.065);
                vec3 mid = vec3(0.04, 0.075, 0.16);
                float wave = 0.5 + 0.5 * sin(uTime * 0.35 + vUv.y * 3.0);
                bg = mix(deep, mid, radial * (0.65 + 0.25 * wave));
            }

            vec3 outRgb = bg * (1.0 - cover) + fx3d;
            gl_FragColor = vec4(outRgb, 1.0);
        }
    `,
};

/**
 * Wraps Three.js PMREM RoomEnvironment + EffectComposer (UnrealBloom + ChromaticAberration + Video/Space Composite).
 * Ensures bloom & optical aberration apply strictly to 3D models/particles without washing out the webcam backdrop.
 */
export class CinematicPipeline {
    constructor(renderer, scene, camera, videoElement) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        this.videoElement = videoElement;

        const pmrem = new THREE.PMREMGenerator(renderer);
        const environment = new RoomEnvironment(renderer);
        this.envTarget = pmrem.fromScene(environment, .04);
        environment.dispose();
        pmrem.dispose();
        this.scene.environment = this.envTarget.texture;
        this.scene.environmentIntensity = 1.18;

        const w = Math.max(1, renderer.domElement.clientWidth || window.innerWidth);
        const h = Math.max(1, renderer.domElement.clientHeight || window.innerHeight);
        // Use 1.0x pixel ratio inside post-processing render targets so Bloom + CA stay 60fps on laptops
        const pr = 1;

        this.baseRT = new THREE.WebGLRenderTarget(w, h, {
            type: THREE.HalfFloatType,
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            depthBuffer: true,
            stencilBuffer: false,
        });

        this.composerRT = new THREE.WebGLRenderTarget(w, h, {
            type: THREE.HalfFloatType,
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            depthBuffer: true,
            stencilBuffer: false,
        });

        this.composer = new EffectComposer(renderer, this.composerRT);
        this.composer.setPixelRatio(pr);
        this.composer.setSize(w, h);

        this.renderPass = new RenderPass(scene, camera, null, new THREE.Color(0x000000), 0);
        this.saveBasePass = new SaveBasePass(this.baseRT);
        this.bloomPass = new UnrealBloomPass(
            new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
            0.68,
            0.38,
            0.84
        );
        this.chromaticPass = new ShaderPass(ChromaticAberrationShader);
        this.chromaticPass.uniforms.resolution.value.set(w, h);
        this.chromaticPass.uniforms.strength.value = 0.0012;
        this.outputPass = new OutputPass();

        this.videoTexture = null;
        if (videoElement) {
            this.videoTexture = new THREE.VideoTexture(videoElement);
            this.videoTexture.minFilter = THREE.LinearFilter;
            this.videoTexture.magFilter = THREE.LinearFilter;
            this.videoTexture.colorSpace = THREE.NoColorSpace;
        }

        this.compositePass = new ShaderPass(BackdropCompositeShader);
        this.compositePass.uniforms.tBase.value = this.baseRT.texture;
        this.compositePass.uniforms.tWebcam.value = this.videoTexture;

        this.composer.addPass(this.renderPass);
        this.composer.addPass(this.saveBasePass);
        this.composer.addPass(this.bloomPass);
        this.composer.addPass(this.chromaticPass);
        this.composer.addPass(this.outputPass);
        this.composer.addPass(this.compositePass);

        this.darkSpaceMode = false;
        this.bloomEnabled = true;
        this.chromaticEnabled = true;
        this.baseBloomStrength = 0.68;
    }

    setDarkSpaceMode(enabled) {
        this.darkSpaceMode = !!enabled;
        this.bloomPass.strength = enabled ? Math.max(this.baseBloomStrength, 0.9) : this.baseBloomStrength;
    }

    setBloomStrength(strength) {
        this.baseBloomStrength = strength;
        this.bloomEnabled = strength > 0.01;
        this.bloomPass.enabled = this.bloomEnabled;
        this.bloomPass.strength = this.darkSpaceMode ? Math.max(strength, strength * 1.15) : strength;
    }

    setChromaticStrength(strength) {
        this.chromaticEnabled = strength > 0.0001;
        this.chromaticPass.enabled = this.chromaticEnabled;
        this.chromaticPass.uniforms.strength.value = strength;
    }

    resize(width, height) {
        const w = Math.max(1, width);
        const h = Math.max(1, height);
        this.composer.setPixelRatio(1);
        this.composer.setSize(w, h);
        this.baseRT.setSize(w, h);
        this.bloomPass.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
        this.chromaticPass.uniforms.resolution.value.set(w, h);
        this.compositePass.uniforms.uCanvasAspect.value = w / h;
    }

    render(elapsed) {
        // Zero-overhead native WebGL render path when post-processing effects are off in Webcam mode
        if (!this.bloomEnabled && !this.chromaticEnabled) {
            this.renderer.setRenderTarget(null);
            this.renderer.setClearColor(0x000000, 0);
            this.renderer.render(this.scene, this.camera);
            return;
        }

        const hasVid = !!(
            this.webcamEnabled &&
            this.videoElement &&
            this.videoElement.readyState >= 2 &&
            this.videoElement.videoWidth > 0 &&
            this.videoElement.srcObject
        );

        if (hasVid && this.videoTexture) {
            const vidTime = this.videoElement.currentTime;
            if (vidTime !== this._lastVidTime) {
                this._lastVidTime = vidTime;
                this.videoTexture.needsUpdate = true;
            }
            this.compositePass.uniforms.uVideoAspect.value =
                this.videoElement.videoWidth / Math.max(1, this.videoElement.videoHeight);
        }

        const w = Math.max(1, this.renderer.domElement.clientWidth || window.innerWidth);
        const h = Math.max(1, this.renderer.domElement.clientHeight || window.innerHeight);
        this.compositePass.uniforms.uCanvasAspect.value = w / h;
        this.compositePass.uniforms.uHasWebcam.value = hasVid ? 1.0 : 0.0;
        this.compositePass.uniforms.uTime.value = elapsed;

        this.composer.render();
    }
}

/**
 * Applies material shader presets (pbr, hologram, xray, gold, points) safely to both static and SkinnedMesh GLBs.
 */
export function applyModelShaderStyle(group, style = 'pbr') {
    if (!group) return;
    group.userData.shaderStyle = style;

    if (style === 'points' && !group.userData.gpuLayers) {
        if (!group.userData.pointCloudHolo) {
            const pc = buildPointCloudOverlayFromGroup(group, 20000);
            if (pc) {
                group.add(pc);
                group.userData.pointCloudHolo = pc;
            }
        }
        if (group.userData.pointCloudHolo) {
            group.userData.pointCloudHolo.visible = true;
            group.traverse((child) => {
                if (child.isMesh && !child.userData.skipShaderStyle) {
                    child.visible = false;
                }
            });
            return;
        }
    }

    if (group.userData.pointCloudHolo) {
        group.userData.pointCloudHolo.visible = false;
    }

    group.traverse((child) => {
        if (child.isMesh) child.visible = true;
        if (!child.isMesh || child.userData.skipShaderStyle) return;

        if (!child.userData.originalMaterial) {
            child.userData.originalMaterial = child.material;
        }
        const orig = child.userData.originalMaterial;

        if (child.userData.styledMaterial && child.userData.styledMaterial !== orig) {
            if (Array.isArray(child.userData.styledMaterial)) {
                child.userData.styledMaterial.forEach((m) => m.dispose());
            } else {
                child.userData.styledMaterial.dispose();
            }
            child.userData.styledMaterial = null;
        }

        if (style === 'pbr' || style === 'points') {
            child.material = orig;
            const mats = Array.isArray(orig) ? orig : [orig];
            mats.forEach((m) => {
                if ('envMapIntensity' in m) m.envMapIntensity = 1.25;
            });
            return;
        }

        const cloneStyled = (srcMat) => {
            const mat = srcMat.clone();
            if (style === 'hologram') {
                mat.color = new THREE.Color(0x0ea5e9);
                if ('emissive' in mat) {
                    mat.emissive = new THREE.Color(0x00e5ff);
                    mat.emissiveIntensity = 1.45;
                }
                if ('metalness' in mat) mat.metalness = 0.85;
                if ('roughness' in mat) mat.roughness = 0.14;
                mat.transparent = true;
                mat.opacity = 0.72;
                mat.wireframe = false;
                mat.depthWrite = true;
            } else if (style === 'xray') {
                mat.color = new THREE.Color(0x0284c7);
                if ('emissive' in mat) {
                    mat.emissive = new THREE.Color(0x38bdf8);
                    mat.emissiveIntensity = 2.0;
                }
                mat.wireframe = true;
                mat.transparent = true;
                mat.opacity = 0.9;
            } else if (style === 'gold') {
                mat.color = new THREE.Color(0xfbbf24);
                if ('emissive' in mat) {
                    mat.emissive = new THREE.Color(0x451a03);
                    mat.emissiveIntensity = 0.45;
                }
                if ('metalness' in mat) mat.metalness = 1.0;
                if ('roughness' in mat) mat.roughness = 0.1;
                mat.transparent = false;
                mat.opacity = 1.0;
                mat.wireframe = false;
            }
            mat.needsUpdate = true;
            return mat;
        };

        const styled = Array.isArray(orig) ? orig.map(cloneStyled) : cloneStyled(orig);
        child.userData.styledMaterial = styled;
        child.material = styled;
    });
}
