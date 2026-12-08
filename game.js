import * as THREE from 'three';
import { GLTFLoader } from 'three/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/loaders/DRACOLoader.js';
import { MeshoptDecoder } from './libs/meshopt_decoder.module.js';
import { AudioManager } from './audioManager.js';
import { SpeechManager } from './SpeechManager.js';
import { CinematicPipeline, applyModelShaderStyle } from './postProcessing.js';
import {
    getSharedGlowTexture,
    AAA_MODEL_PRESETS,
    resolvePromptToRealAsset,
    normalizeLoadedModel,
    buildCosmicUniverseGroup,
    prepareModelForDisassembly,
    synthesizeOfflineBlueprint,
    buildBlueprintGroup,
    applyExplode,
    clearManualOffsets,
    updateRigAnimation,
    findPartAtScreenPoint,
    ParticleDissolver,
} from './ai3dEngine.js';
import {
    createHologramPedestalGroup,
    triggerPedestalShockwave,
    updateHologramPedestal,
    createGPUStarSunGroup,
    createGPUSaturnKeplerGroup,
    createDoctorStrangePortalGroup,
    updateGPULayers,
} from './glslArtEngine.js';
import { JarvisUniverse, JARVIS_SHAPE_INFO } from './jarvisParticles.js';
import { StudyWorkspace } from './studyWorkspace.js';
import { DriverWorkspace } from './driverWorkspace.js';
import { openCameraVision } from './cameraVisionClient.js';

const MODE_LABELS = {
    auto: { label: 'Mặc định', base: '#22d3ee', text: '#020617', hand: new THREE.Color('#22d3ee') },
    drag: { label: 'Di chuyển', base: '#00FFFF', text: '#000000', hand: new THREE.Color('#00FFFF') },
    rotate: { label: 'Xoay', base: '#FF00FF', text: '#FFFFFF', hand: new THREE.Color('#FF00FF') },
    scale: { label: 'Thu phóng', base: '#FFFF00', text: '#000000', hand: new THREE.Color('#FFFF00') },
    animate: { label: 'Động tác', base: '#FFA500', text: '#000000', hand: new THREE.Color('#FFA500') },
    explode: { label: 'Phân tách', base: '#fb7185', text: '#FFFFFF', hand: new THREE.Color('#fb7185') },
};

const PROCEDURAL_ACTION_LABELS = [
    { id: 'idle', label: 'Đứng thở' },
    { id: 'walk', label: 'Đi bộ' },
    { id: 'wave', label: 'Vẫy chào' },
    { id: 'dance', label: 'Nhảy múa' },
    { id: 'attack', label: 'Năng lượng' },
];

const STAN_ANIM_LABELS = {
    Dance: 'Nhảy múa',
    Death: 'Ngã gục',
    Hello: 'Chào hỏi',
    HitRecieve_1: 'Trúng đòn 1',
    HitRecieve_2: 'Trúng đòn 2',
    Idle: 'Đứng yên',
    Jump: 'Nhảy cao',
    Kick: 'Đá',
    Main: 'Chạy tuabin Ion',
    No: 'Lắc đầu',
    Pickup: 'Nhặt đồ',
    Punch: 'Tung đấm',
    Run: 'Chạy',
    Running: 'Chạy nhanh',
    Run_Holding: 'Chạy (cầm đồ)',
    Shoot: 'Bắn',
    Sitting: 'Ngồi xuống',
    Standing: 'Đứng dậy',
    SwordSlash: 'Chém kiếm',
    ThumbsUp: 'Tuyệt vời',
    Walk: 'Đi bộ',
    Walking: 'Đi bộ',
    WalkJump: 'Đi & nhảy',
    Walk_Holding: 'Đi bộ (cầm đồ)',
    Wave: 'Vẫy tay',
    Yes: 'Gật đầu',
};

export class Game {
    constructor(renderDiv) {
        this.renderDiv = renderDiv;
        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.videoElement = null;
        this.handTracking = null;
        this.touchControls = window.matchMedia('(pointer: coarse)').matches;
        this.hands = [];
        this.handLineMaterial = null;
        this.fingertipMaterialHand1 = null;
        this.fingertipMaterialHand2 = null;
        this.fingertipLandmarkIndices = [0, 4, 8, 12, 16, 20];
        this.handConnections = null;

        this.gameState = 'idle';
        this.cameraBackground = false;
        this.frameId = 0;
        this.modelLoadId = 0;
        this.clock = new THREE.Clock();
        this.audioManager = new AudioManager();
        this.lastLandmarkPositions = [[], []];
        this.lastInspectMs = 0;
        this.lastInspectPos = new THREE.Vector2(-9999, -9999);
        this.activeGestureStatus = '';

        // Model & Animation state
        this.pandaModel = null;
        this.stanTemplate = null;
        this.animationMixer = null;
        this.animationClips = [];
        this.animationActions = {};
        this.currentAction = null;

        // Speech & AI state
        this.speechManager = null;
        this.speechBubble = null;
        this.speechBubbleTimeout = null;
        this.isSpeechActive = false;
        try { localStorage.removeItem('gemini_api_key'); } catch {}
        this.hasServerApiKey = false;
        this.serverMaskedKey = '';

        // Interaction state
        this.hubMode = 4;
        this.interactionMode = 'auto';
        this.interactionModeButtons = {};
        this.grabbingHandIndex = -1;
        this.pickedUpModel = null;
        this.grabbedPartMesh = null;
        this.grabbedPartDepth = 0;
        this.partDragOffset = new THREE.Vector3();
        this.modelDragOffset = new THREE.Vector3();
        this.modelGrabStartDepth = 0;

        this.rotateHandIndex = -1;
        this.rotateLastHandPos = null;
        this.rotateSensitivity = 0.015;

        this.scaleInitialPinchDistance = null;
        this.scaleInitialModelScale = null;
        this.scaleSensitivity = 0.25;

        this.animationControlHandIndex = -1;
        this.animationControlInitialPinchY = null;
        this.animationScrollThreshold = 40;

        this.grabbingPulseSpeed = 8;
        this.grabbingPulseAmplitude = 0.45;
        this.pulseBaseScale = 1.0;
        this.fingertipDefaultOpacity = 0.45;
        this.fingertipGrabOpacity = 1.0;

        // Visual toggles
        this.darkSpaceMode = false;
        this.showHandSkeleton = true;

        // Explode / Dissolve / Raycast state
        this.isExploded = false;
        this.targetExplode = 0;
        this.currentExplode = 0;
        this.explodeInitDist = null;
        this.explodeInitFactor = 0;
        this.isDissolved = false;
        this.dissolver = null;
        this.raycaster = new THREE.Raycaster();
        this.lastInspectedName = '';

        // Particle scene, renderer settings and rotation inertia
        this.jarvisUniverse = null;
        this.pipeline = null;
        this.hologramPedestal = null;
        this.hologramStageEnabled = false;
        this.rotVelX = 0;
        this.rotVelY = 0;
        this.currentShaderStyle = 'pbr';
        this.currentPresetKey = 'robot';
        this.bloomEnabled = false;
        this.chromaticEnabled = false;

        this._init().catch((error) => {
            console.error('Initialization error:', error);
        });
    }


    async _init() {
        this._setupDOM();
        this._setupSpeechRecognition();
        this.studyView = new StudyWorkspace();
        this.driverView = new DriverWorkspace();
        this._setWorkspacePane(location.hash === '#goc-tai-xe' ? 'driver' : 'study');
        window.addEventListener('hashchange', () => {
            if (this.hubMode !== 4) return;
            this._setWorkspacePane(location.hash === '#goc-tai-xe' ? 'driver' : 'study');
            window.scrollTo(0, 0);
        });
        this._setupHubAndControls();
        this._setupDragAndDrop();
        this._setupMouseControls();
        window.addEventListener('resize', () => this._onResize());
        window.addEventListener('pagehide', () => {
            this._stopCamera();
            this.speechManager.stopRecognition();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) return;
            this._clearHands();
            this.clock.getDelta();
            this._scheduleFrame();
        });
    }

    _ensureStudio() {
        if (this.renderer) return true;
        try {
            this._setupThree();
            this.gltfLoader = this._createGltfLoader();
            this.clock.start();
            return true;
        } catch (error) {
            this.renderer?.domElement.remove();
            this.renderer?.dispose();
            this.renderer = null;
            this.hands = [];
            this._showStatusBanner('Không mở được cảnh 3D. Hãy kiểm tra hỗ trợ WebGL và tăng tốc đồ họa của trình duyệt.', 'red');
            console.warn('3D initialization failed:', error);
            return false;
        }
    }

    _setupDOM() {
        this.instructionTextElement = document.querySelector('#instruction-text');

        this.videoElement = document.createElement('video');
        this.videoElement.style.position = 'absolute';
        this.videoElement.style.top = '0';
        this.videoElement.style.left = '0';
        this.videoElement.style.width = '100%';
        this.videoElement.style.height = '100%';
        this.videoElement.style.objectFit = 'cover';
        this.videoElement.style.transform = 'scaleX(-1)';
        this.videoElement.style.opacity = '0';
        this.videoElement.style.pointerEvents = 'none';
        this.videoElement.autoplay = true;
        this.videoElement.muted = true;
        this.videoElement.playsInline = true;
        this.videoElement.style.zIndex = '0';
        this.renderDiv.appendChild(this.videoElement);

        this.speechBubble = document.createElement('div');
        this.speechBubble.id = 'speech-bubble';
        this.speechBubble.style.position = 'absolute';
        this.speechBubble.style.bottom = '54px';
        this.speechBubble.style.left = '50%';
        this.speechBubble.style.transform = 'translateX(-50%)';
        this.speechBubble.style.padding = '6px 15px';
        this.speechBubble.style.backgroundColor = 'rgba(15, 23, 42, 0.86)';
        this.speechBubble.style.border = '1px solid rgba(56, 189, 248, 0.45)';
        this.speechBubble.style.borderRadius = '999px';
        this.speechBubble.style.color = '#f8fafc';
        this.speechBubble.style.fontSize = '12.5px';
        this.speechBubble.style.maxWidth = '50vw';
        this.speechBubble.style.textAlign = 'center';
        this.speechBubble.style.zIndex = '48';
        this.speechBubble.style.opacity = '0.78';
        this.speechBubble.style.pointerEvents = 'none';
        this.speechBubble.style.transition = 'all 0.25s ease';
        this.speechBubble.textContent = 'Đang nghe…';
        this.renderDiv.appendChild(this.speechBubble);

        this.animationButtonsContainer = document.createElement('div');
        this.animationButtonsContainer.id = 'animation-buttons-container';
        this.animationButtonsContainer.style.position = 'absolute';
        this.animationButtonsContainer.style.top = '155px';
        this.animationButtonsContainer.style.left = '10px';
        this.animationButtonsContainer.style.zIndex = '46';
        this.animationButtonsContainer.style.display = 'none';
        this.animationButtonsContainer.style.flexDirection = 'column';
        this.animationButtonsContainer.style.gap = '4px';
        this.animationButtonsContainer.style.maxHeight = '36vh';
        this.animationButtonsContainer.style.overflowY = 'auto';
        this.animationButtonsContainer.style.paddingRight = '4px';
        this.renderDiv.appendChild(this.animationButtonsContainer);

        this.interactionModeContainer = document.createElement('div');
        this.interactionModeContainer.id = 'interaction-mode-container';
        this.interactionModeContainer.style.position = 'absolute';
        this.interactionModeContainer.style.top = '56px';
        this.interactionModeContainer.style.right = '10px';
        this.interactionModeContainer.style.zIndex = '48';
        this.interactionModeContainer.style.display = 'none';
        this.interactionModeContainer.style.flexDirection = 'column';
        this.interactionModeContainer.style.gap = '5px';
        this.renderDiv.appendChild(this.interactionModeContainer);

        Object.keys(MODE_LABELS).forEach((modeId) => {
            const cfg = MODE_LABELS[modeId];
            const button = document.createElement('button');
            button.innerText = cfg.label;
            button.id = `interaction-mode-${modeId}`;
            button.style.padding = '7px 12px';
            button.style.fontSize = '12.5px';
            button.style.fontWeight = '700';
            button.style.borderRadius = '8px';
            button.style.border = '1px solid rgba(148,163,184,0.4)';
            button.style.cursor = 'pointer';
            button.style.transition = 'all 0.2s ease';
            button.style.backdropFilter = 'blur(8px)';
            button.addEventListener('click', () => this._setInteractionMode(modeId));
            this.interactionModeContainer.appendChild(button);
            this.interactionModeButtons[modeId] = button;
        });

        this._updateInteractionModeButtonStyles();
        this._updateInstructionText();
    }

    screenToWorldAtZ(screenX, screenY, targetZ = 0, target = new THREE.Vector3()) {
        const ndcX = screenX / (this.studioWidth / 2);
        const ndcY = screenY / (this.studioHeight / 2);
        const origin = this.camera.position;
        target.set(ndcX, ndcY, 0.5).unproject(this.camera).sub(origin);
        return target.multiplyScalar((targetZ - origin.z) / target.z).add(origin);
    }

    _createGltfLoader(manager) {
        const dracoLoader = new DRACOLoader();
        dracoLoader.setDecoderPath('libs/draco/gltf/');
        const loader = new GLTFLoader(manager);
        loader.setDRACOLoader(dracoLoader);
        loader.setMeshoptDecoder(MeshoptDecoder);
        return loader;
    }

    _setupThree() {
        const width = this.renderDiv.clientWidth;
        const height = window.innerHeight;
        this.scene = new THREE.Scene();

        // True 3D PerspectiveCamera for rich spatial depth
        this.camera = new THREE.PerspectiveCamera(45, width / height, 1, 5000);
        this.camera.position.set(0, 0, 700);
        this.camera.lookAt(0, 0, 0);

        this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
        this.renderer.setSize(width, height);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.15;
        this.renderer.domElement.style.position = 'absolute';
        this.renderer.domElement.style.top = '0';
        this.renderer.domElement.style.left = '0';
        this.renderer.domElement.style.zIndex = '2';
        this.renderer.domElement.style.pointerEvents = 'none';
        this.renderDiv.appendChild(this.renderer.domElement);

        const ambientLight = new THREE.AmbientLight(0xdbeafe, 0.95);
        this.scene.add(ambientLight);

        const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
        keyLight.position.set(220, 340, 480);
        this.scene.add(keyLight);

        const fillLight = new THREE.DirectionalLight(0xe0f2fe, 1.1);
        fillLight.position.set(-280, -120, 320);
        this.scene.add(fillLight);

        const rimCyan = new THREE.PointLight(0x00f5ff, 2.4, 2400);
        rimCyan.position.set(-360, 180, 260);
        this.scene.add(rimCyan);

        const rimViolet = new THREE.PointLight(0xa855f7, 2.2, 2400);
        rimViolet.position.set(360, -160, 240);
        this.scene.add(rimViolet);

        this.dissolver = new ParticleDissolver(this.scene);
        this.hologramPedestal = createHologramPedestalGroup();
        this.hologramPedestal.visible = false;
        this.scene.add(this.hologramPedestal);
        this.pipeline = new CinematicPipeline(this.renderer, this.scene, this.camera, this.videoElement);
        this.pipeline.setBloomStrength(this.bloomEnabled ? .65 : 0);
        this.pipeline.setChromaticStrength(this.chromaticEnabled ? .0012 : 0);
        this.renderer.domElement.addEventListener('webglcontextlost', () => {
            this._showStatusBanner('Cảnh 3D bị gián đoạn. Hãy tải lại trang nếu cảnh chưa phục hồi.');
        });

        this.handLineMaterial = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78 });
        const initColor = MODE_LABELS[this.interactionMode].hand;
        this.fingertipMaterialHand1 = new THREE.MeshBasicMaterial({
            color: initColor.clone(),
            side: THREE.DoubleSide,
            transparent: true,
            opacity: this.fingertipDefaultOpacity,
        });
        this.fingertipMaterialHand2 = new THREE.MeshBasicMaterial({
            color: initColor.clone(),
            side: THREE.DoubleSide,
            transparent: true,
            opacity: this.fingertipDefaultOpacity,
        });

        this.handConnections = [
            [0, 1], [1, 2], [2, 3], [3, 4],
            [0, 5], [5, 6], [6, 7], [7, 8],
            [0, 9], [9, 10], [10, 11], [11, 12],
            [0, 13], [13, 14], [14, 15], [15, 16],
            [0, 17], [17, 18], [18, 19], [19, 20],
            [5, 9], [9, 13], [13, 17],
        ];

        const sharedCircleGeoSmall = new THREE.CircleGeometry(5, 14);
        const sharedCircleGeoWrist = new THREE.CircleGeometry(7, 14);
        const sharedPalmRingGeo = new THREE.RingGeometry(20, 24, 28);
        const sharedPalmOuterGeo = new THREE.RingGeometry(30, 32, 6);
        for (let i = 0; i < 2; i++) {
            const lineGroup = new THREE.Group();
            lineGroup.visible = false;
            this.scene.add(lineGroup);

            // Zero-allocation persistent LineSegments + 5 reusable fingertip meshes + Tony Stark Palm HUD
            const posBuf = new Float32Array(this.handConnections.length * 6);
            const lineGeo = new THREE.BufferGeometry();
            lineGeo.setAttribute('position', new THREE.BufferAttribute(posBuf, 3));
            const lineSegments = new THREE.LineSegments(lineGeo, this.handLineMaterial);
            lineGroup.add(lineSegments);

            const dotMat = i === 0 ? this.fingertipMaterialHand1 : this.fingertipMaterialHand2;
            const dotMeshes = this.fingertipLandmarkIndices.map((lmIdx) => {
                const m = new THREE.Mesh(lmIdx === 0 ? sharedCircleGeoWrist : sharedCircleGeoSmall, dotMat);
                lineGroup.add(m);
                return m;
            });

            const palmMat = new THREE.MeshBasicMaterial({
                color: i === 0 ? 0x22d3ee : 0xf472b6,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0.72,
                blending: THREE.AdditiveBlending,
            });
            const palmReticle = new THREE.Group();
            const rInner = new THREE.Mesh(sharedPalmRingGeo, palmMat);
            const rOuter = new THREE.Mesh(sharedPalmOuterGeo, palmMat);
            palmReticle.add(rInner, rOuter);
            lineGroup.add(palmReticle);

            this.hands.push({
                landmarks: null,
                anchorPos: new THREE.Vector3(),
                lineGroup,
                linePosBuf: posBuf,
                lineGeo,
                dotMeshes,
                palmReticle,
                palmMat,
                points3DCache: Array.from({ length: 21 }, () => new THREE.Vector3()),
                isPinching: false,
                pinchPointScreen: new THREE.Vector2(),
                indexTipScreen: new THREE.Vector2(),
                isFist: false,
            });
        }
    }

    _setupHubAndControls() {
        document.querySelectorAll('[data-enter-hub]').forEach((button) => {
            button.addEventListener('click', () => this.enterHubMode(Number(button.dataset.enterHub)));
        });
        document.getElementById('btn-back-hub').addEventListener('click', () => this.enterHubMode(4));
        document.getElementById('btn-fit-view').addEventListener('click', () => this._resetCurrentScene());
        document.getElementById('btn-save-view').addEventListener('click', () => this._saveSceneImage());
        document.querySelectorAll('.mode-tab').forEach((button) => {
            button.addEventListener('click', () => this.enterHubMode(Number(button.dataset.hub)));
        });

        const btnBg = document.getElementById('btn-toggle-bg');
        btnBg.addEventListener('click', () => {
            this.cameraBackground = !this.cameraBackground;
            this._setBackdropMode(this.darkSpaceMode);
        });

        const btnBloom = document.getElementById('btn-toggle-bloom');
        if (btnBloom) {
            btnBloom.addEventListener('click', () => {
                this.bloomEnabled = !this.bloomEnabled;
                btnBloom.classList.toggle('active', this.bloomEnabled);
                btnBloom.textContent = this.bloomEnabled ? 'Bloom: Bật' : 'Bloom: Tắt';
                if (this.pipeline) this.pipeline.setBloomStrength(this.bloomEnabled ? 0.72 : 0);
            });
        }

        const btnChromatic = document.getElementById('btn-toggle-chromatic');
        if (btnChromatic) {
            btnChromatic.addEventListener('click', () => {
                this.chromaticEnabled = !this.chromaticEnabled;
                btnChromatic.classList.toggle('active', this.chromaticEnabled);
                btnChromatic.textContent = this.chromaticEnabled ? 'Quang sai: Bật' : 'Quang sai: Tắt';
                if (this.pipeline) this.pipeline.setChromaticStrength(this.chromaticEnabled ? 0.0014 : 0);
            });
        }

        const btnHands = document.getElementById('btn-toggle-hands');
        btnHands.addEventListener('click', () => {
            this.showHandSkeleton = !this.showHandSkeleton;
            btnHands.textContent = this.showHandSkeleton ? 'Khung tay: Bật' : 'Khung tay: Ẩn';
            if (!this.showHandSkeleton) {
                this.hands.forEach((h) => { if (h.lineGroup) h.lineGroup.visible = false; });
            }
        });

        const btnTts = document.getElementById('btn-toggle-tts');
        btnTts.addEventListener('click', () => {
            if (!this.speechManager.hasVietnameseVoice()) {
                document.getElementById('device-status').textContent = 'Trình duyệt chưa có giọng đọc tiếng Việt.';
                return;
            }
            const enabled = !this.speechManager.ttsEnabled;
            this.speechManager.ttsEnabled = enabled;
            if (!enabled) window.speechSynthesis.cancel();
            btnTts.textContent = enabled ? 'Tắt giọng đọc' : 'Bật giọng đọc';
            btnTts.setAttribute('aria-pressed', String(enabled));
        });
        document.getElementById('btn-camera').addEventListener('click', () => this._toggleCamera());
        document.getElementById('btn-mic').addEventListener('click', () => {
            const status = document.getElementById('device-status');
            if (!this.speechManager.recognition) {
                status.textContent = 'Trình duyệt này chưa hỗ trợ nhận dạng giọng nói.';
                return;
            }
            if (this.speechManager.shouldRestart) {
                this.speechManager.stopRecognition();
                this._updateMicButton('Micro đã tắt.');
            } else {
                this.speechManager.requestPermissionAndStart();
                this._updateMicButton('Đang mở micro…');
            }
        });

        const apiModal = document.getElementById('api-modal');
        const keyInput = document.getElementById('input-gemini-key');
        const btnSave = document.getElementById('btn-save-api');
        const btnClear = document.getElementById('btn-clear-api');
        const feedback = document.getElementById('api-modal-feedback');
        const showFeedback = (message, error = false) => {
            feedback.textContent = message;
            feedback.classList.toggle('hidden', !message);
            feedback.classList.toggle('error', error);
        };
        const openModal = () => {
            keyInput.value = '';
            showFeedback('');
            apiModal.showModal();
            this._refreshApiKeyStatus();
        };
        document.getElementById('btn-open-api').addEventListener('click', openModal);
        document.getElementById('btn-close-api').addEventListener('click', () => apiModal.close());
        apiModal.addEventListener('close', () => { keyInput.value = ''; });

        const changeKey = async (key) => {
            btnSave.disabled = btnClear.disabled = true;
            showFeedback(key ? 'Đang kiểm tra kết nối…' : 'Đang gỡ khóa…');
            try {
                const result = await fetch('/api/ai-save-key', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ apiKey: key }),
                    signal: AbortSignal.timeout(13000),
                });
                const data = await result.json();
                if (!result.ok || !data.ok) throw new Error(key ? 'Không xác thực được khóa Gemini.' : 'Chưa gỡ được khóa.');
                keyInput.value = '';
                this.hasServerApiKey = Boolean(data.hasKey);
                this.serverMaskedKey = data.maskedKey || '';
                this._updateApiKeyBadges();
                showFeedback(key ? 'Đã lưu khóa trên máy chủ cục bộ.' : 'Đã gỡ khóa trên máy chủ cục bộ.');
            } catch (error) {
                showFeedback(error.name === 'TimeoutError' ? 'Máy chủ phản hồi quá chậm. Hãy thử lại.' : error.message, true);
            } finally {
                btnSave.disabled = btnClear.disabled = false;
            }
        };
        btnSave.addEventListener('click', () => {
            const key = keyInput.value.trim();
            if (key) changeKey(key);
            else showFeedback('Nhập khóa Gemini để kiểm tra.', true);
        });
        btnClear.addEventListener('click', () => changeKey(''));
        keyInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !btnSave.disabled) btnSave.click();
        });

        this._refreshApiKeyStatus();

        const presetSelect = document.getElementById('model-preset-select');
        presetSelect.add(new Option('Chọn mô hình', ''));
        presetSelect.options[0].disabled = true;
        document.querySelectorAll('[data-preset]').forEach((button) => {
            presetSelect.add(new Option(button.textContent.trim(), button.dataset.preset));
            button.addEventListener('click', () => this._loadPresetModel(button.dataset.preset));
        });
        presetSelect.value = this.currentPresetKey;
        presetSelect.addEventListener('change', () => this._loadPresetModel(presetSelect.value));

        document.querySelectorAll('[data-shader]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const shader = btn.getAttribute('data-shader');
                this._setShaderStyle(shader);
            });
        });

        document.getElementById('file-model-input').addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                this._loadDroppedModel([...e.target.files]);
                e.target.value = '';
            }
        });

        document.querySelectorAll('.jarvis-shape').forEach((btn) => {
            btn.addEventListener('click', () => {
                const shape = btn.getAttribute('data-jshape');
                this._selectJarvisShape(shape);
            });
        });
        document.querySelectorAll('.jarvis-theme').forEach((btn) => {
            btn.addEventListener('click', () => {
                const theme = btn.getAttribute('data-jtheme');
                this.jarvisUniverse.morphTo(this.jarvisUniverse.currentShape, theme);
                this.audioManager.playMagicChime();
            });
        });

        const btnStage = document.getElementById('btn-fx-stage');
        if (btnStage) {
            btnStage.addEventListener('click', () => {
                this.hologramStageEnabled = !this.hologramStageEnabled;
                btnStage.classList.toggle('active', this.hologramStageEnabled);
                btnStage.innerText = this.hologramStageEnabled ? 'Đế Holo: Bật' : 'Đế Holo: Tắt';
                if (this.hologramPedestal) {
                    this.hologramPedestal.visible = this.hologramStageEnabled && this.hubMode > 0 && this.hubMode !== 3;
                }
            });
        }
        document.getElementById('btn-fx-explode').addEventListener('click', () => this._toggleExplode());
        document.getElementById('btn-fx-dissolve').addEventListener('click', () => this._toggleDissolve());
        document.getElementById('btn-fx-reset').addEventListener('click', () => this._resetCurrentScene());
    }

    _hasGeminiKey() {
        return this.hasServerApiKey;
    }

    _updateApiKeyBadges() {
        document.getElementById('api-status-badge').textContent = this.hasServerApiKey
            ? 'Đã kết nối khóa ' + (this.serverMaskedKey || 'Gemini') + '.'
            : 'Chưa kết nối Gemini.';
    }

    async _refreshApiKeyStatus() {
        try {
            const res = await fetch('/api/ai-status', { signal: AbortSignal.timeout(2500) });
            if (res.ok) {
                const data = await res.json();
                this.hasServerApiKey = Boolean(data && data.hasKey);
                this.serverMaskedKey = (data && data.maskedKey) || '';
            }
        } catch {}
        this._updateApiKeyBadges();
    }

    _setBackdropMode(isDarkSpace) {
        this.darkSpaceMode = isDarkSpace;
        const showCamera = this.cameraBackground && this.gameState === 'tracking';
        document.getElementById('space-backdrop').classList.toggle('hidden', !isDarkSpace || showCamera);
        this.videoElement.style.opacity = showCamera ? '.88' : '0';
        document.getElementById('btn-toggle-bg').textContent = this.cameraBackground ? 'Nền: Camera' : 'Nền: Tối';
        if (this.pipeline) this.pipeline.webcamEnabled = showCamera;
    }

    _setShaderStyle(style) {
        this.currentShaderStyle = style || 'pbr';
        document.querySelectorAll('[data-shader]').forEach((b) => {
            b.classList.toggle('active', b.getAttribute('data-shader') === this.currentShaderStyle);
        });
        if (this.pandaModel) {
            applyModelShaderStyle(this.pandaModel, this.currentShaderStyle);
            this.audioManager.playInteractionClickSound();
        }
    }

    _setWorkspacePane(active) {
        this.studyView.setVisible(active === 'study');
        this.driverView.setVisible(active === 'driver');
        document.querySelectorAll('[data-pane]').forEach((pane) => {
            pane.classList.toggle('hidden', pane.dataset.pane !== active);
        });
        document.querySelectorAll('[data-workspace-link]').forEach((link) => {
            if (link.dataset.workspaceLink === active) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
        });
    }

    enterHubMode(mode) {
        if (![1, 3, 4].includes(mode) || (mode !== 4 && !this._ensureStudio())) return;
        if (mode === 4 && this.hubMode !== 4) {
            this._stopCamera();
            this.speechManager.stopRecognition();
            this._updateMicButton();
            document.getElementById('device-status').textContent = '';
            document.getElementById('api-modal').close();
        }
        this.hubMode = mode;
        document.getElementById('study-workspace').classList.toggle('hidden', mode !== 4);
        document.getElementById('workspace-message').classList.add('hidden');
        if (mode === 4 && location.hash === '#goc-tai-xe') history.replaceState(null, '', '#goc-hoc');
        this._setWorkspacePane(mode === 4 ? 'study' : null);
        document.getElementById('studio-message').classList.add('hidden');
        if (mode === 3) this.jarvisUniverse ||= new JarvisUniverse(
            this.scene, (x, y, z, target) => this.screenToWorldAtZ(x, y, z, target), this.touchControls ? 5200 : 10500
        );
        this.renderDiv.dataset.mode = String(mode);
        document.getElementById('top-bar').classList.toggle('hidden', mode === 4);
        this.instructionTextElement.hidden = mode === 4;
        document.querySelectorAll('.mode-tab').forEach((tab) => {
            const selected = Number(tab.dataset.hub) === mode;
            tab.classList.toggle('active', selected);
            tab.setAttribute('aria-pressed', String(selected));
        });

        const presetBar = document.getElementById('model-preset-bar');
        const jarvisBar = document.getElementById('jarvis-bar');
        const aiPanel = document.getElementById('ai-analysis-panel');
        const fxControls = document.getElementById('fx-controls');

        presetBar.classList.toggle('hidden', mode !== 1);
        jarvisBar.classList.toggle('hidden', mode !== 3);
        aiPanel.classList.toggle('hidden', mode === 4);
        fxControls.classList.toggle('hidden', mode !== 1);
        this.interactionModeContainer.style.display = mode === 1 ? 'flex' : 'none';
        if (!this.renderer) return;
        this._onResize();
        this._scheduleFrame();

        if (mode === 1) {
            if (!this.pandaModel) {
                this._loadPresetModel(this.currentPresetKey || 'robot', 'pbr');
            } else {
                this.pandaModel.visible = true;
                this._updateAIPanel(this.modelTitle, this.modelSummary);
            }
            if (this.hologramPedestal) this.hologramPedestal.visible = this.hologramStageEnabled;
            this.jarvisUniverse?.setVisible(false);
            this._setBackdropMode(false);
            this._configureModelControls();
            this._setInteractionMode(this.gameState === 'tracking' ? 'auto' : 'rotate');

        } else if (mode === 3) {
            if (this.pandaModel) this.pandaModel.visible = false;
            if (this.hologramPedestal) this.hologramPedestal.visible = false;
            this.animationButtonsContainer.style.display = 'none';
            this.jarvisUniverse.setVisible(true);
            this._setBackdropMode(true);
            this._selectJarvisShape(this.jarvisUniverse.currentShape);
            this._updateInstructionText();
        } else if (mode === 4) {
            if (this.pandaModel) this.pandaModel.visible = false;
            if (this.hologramPedestal) this.hologramPedestal.visible = false;
            this.animationButtonsContainer.style.display = 'none';
            this.jarvisUniverse?.setVisible(false);
            this._setBackdropMode(false);
            this.activeGestureStatus = '';
        }
    }

    _configureModelControls() {
        const controls = ['drag', 'rotate', 'scale', 'animate'];
        if (this.gameState === 'tracking') controls.push('auto', 'explode');
        this._configureAvailableModeButtons(controls);
    }

    _configureAvailableModeButtons(allowedIds) {
        Object.keys(this.interactionModeButtons).forEach((id) => {
            this.interactionModeButtons[id].style.display = allowedIds.includes(id) ? 'block' : 'none';
        });
    }

    _selectJarvisShape(shape) {
        if (!JARVIS_SHAPE_INFO[shape]) shape = 'galaxy';
        document.querySelectorAll('.jarvis-shape').forEach((b) => {
            b.classList.toggle('active', b.getAttribute('data-jshape') === shape);
        });
        this.jarvisUniverse.morphTo(shape);
        this.audioManager.playMagicChime();
        const info = JARVIS_SHAPE_INFO[shape];
        const summary = info.summary || info.desc || '';
        this._updateAIPanel(info.title, summary);
        if (this.speechManager) this.speechManager.speak(`${info.title}. ${summary}`);
    }

    _updateAIPanel(title, desc, partInfo = null) {
        document.getElementById('ai-title').innerText = title || 'AI Sẵn Sàng';
        document.getElementById('ai-desc').innerText = desc || '';
        const box = document.getElementById('ai-part-inspector');
        if (partInfo) {
            box.classList.remove('hidden');
            document.getElementById('ai-part-name').innerText = partInfo.name;
            document.getElementById('ai-part-role').innerText = partInfo.role || '';
        } else {
            box.classList.add('hidden');
        }
    }

    async _generateAIArtwork(promptText) {
        if (this.hubMode !== 1 && this.hubMode !== 3) return;
        const mode = this.hubMode;
        const loadId = ++this.modelLoadId;
        const prompt = promptText.trim();
        const matched = resolvePromptToRealAsset(prompt);
        if (matched.type === 'glb') {
            await this._loadPresetModel(matched.preset, matched.shader);
            if (this.hubMode === 1) this._setInteractionMode('auto');
            return;
        }

        let model;
        if (matched.type === 'portal') model = createDoctorStrangePortalGroup();
        else if (matched.type === 'gpu_sun') model = createGPUStarSunGroup();
        else if (matched.type === 'gpu_saturn') model = createGPUSaturnKeplerGroup();
        else if (matched.type === 'cosmic') model = buildCosmicUniverseGroup();

        if (model) {
            const { title, summary } = model.userData.blueprint;
            prepareModelForDisassembly(model);
            this._installNewModelGroup(model, 1, title, summary);
            this.audioManager.playMagicChime();
            this._setInteractionMode('auto');
            this.speechManager.speak(title);
            return;
        }

        let blueprint;
        if (this._hasGeminiKey()) {
            this._updateAIPanel('Đang tạo mô hình', 'Đang xử lý mô tả…');
            try {
                const response = await fetch('/api/ai-generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ prompt, mode: mode === 3 ? 'jarvis' : 'art' }),
                    signal: AbortSignal.timeout(12000),
                });
                const result = await response.json();
                if (result?.ok) blueprint = result.blueprint;
            } catch (error) {
                console.warn('Gemini fallback to local generation:', error);
            }
        }

        if (loadId !== this.modelLoadId || mode !== this.hubMode) return;
        if (mode === 3) {
            if (blueprint?.jarvisShape) this._selectJarvisShape(blueprint.jarvisShape);
            return;
        }
        blueprint ||= synthesizeOfflineBlueprint(prompt);
        const summary = blueprint.analysis || blueprint.summary || '';
        this._installNewModelGroup(buildBlueprintGroup(blueprint), 1, blueprint.title, summary);
        this.audioManager.playMagicChime();
        this.speechManager.speak(blueprint.title + '. ' + summary);
        this._setInteractionMode('auto');
    }

    _disposeModel(group) {
        const resources = new Set();
        group.traverse((object) => {
            if (object.geometry) resources.add(object.geometry);
            const materials = [object.material, object.userData?.originalMaterial].flat().filter(Boolean);
            for (const material of materials) {
                resources.add(material);
                for (const value of Object.values(material)) if (value?.isTexture && value !== getSharedGlowTexture()) resources.add(value);
            }
        });
        resources.forEach((resource) => resource.dispose());
    }

    _installNewModelGroup(newGroup, scaleVal = 1.0, title = 'Mô hình 3D', analysis = '') {
        const previousModel = this.pandaModel;
        if (this.animationMixer) {
            this.animationMixer.stopAllAction();
            if (previousModel) this.animationMixer.uncacheRoot(previousModel);
            this.animationMixer = null;
        }
        this.animationActions = {};
        this.animationClips = [];
        this.currentAction = null;
        if (previousModel) {
            this.scene.remove(previousModel);
            this._disposeModel(previousModel);
        }
        this.isExploded = false;
        this.targetExplode = 0;
        this.currentExplode = 0;
        this.isDissolved = false;
        this.grabbedPartMesh = null;
        this.dissolver.dispose();
        const expBtn = document.getElementById('btn-fx-explode');
        expBtn.classList.remove('active');
        expBtn.innerText = 'Phân tách';
        document.getElementById('btn-fx-dissolve').classList.remove('active');
        document.getElementById('btn-fx-dissolve').innerText = 'Giải thể hạt';

        this.pandaModel = newGroup;
        this.pandaModel.visible = this.hubMode === 1;
        this.modelTitle = title;
        this.modelSummary = analysis;
        this.pandaModel.scale.set(scaleVal, scaleVal, scaleVal);
        this.pandaModel.position.set(0, 0, 0);
        this.rotVelX = 0;
        this.rotVelY = 0;
        this.scene.add(this.pandaModel);
        triggerPedestalShockwave(this.hologramPedestal);

        this._setShaderStyle(this.currentShaderStyle);
        this._rebuildAnimationButtonsForCurrentModel();
        if (this.hubMode === 1) this._updateAIPanel(title, analysis);
    }

    async _loadPresetModel(presetKey = 'robot', overrideShader = null) {
        const loadId = ++this.modelLoadId;
        document.getElementById('model-preset-select').value = presetKey;
        if (presetKey === 'portal' || presetKey === 'sun24k' || presetKey === 'saturn26k') {
            this.currentPresetKey = presetKey;
            document.querySelectorAll('[data-preset]').forEach((b) => {
                b.classList.toggle('active', b.getAttribute('data-preset') === presetKey);
            });
            const art = presetKey === 'portal'
                ? createDoctorStrangePortalGroup()
                : presetKey === 'sun24k'
                    ? createGPUStarSunGroup()
                    : createGPUSaturnKeplerGroup();
            prepareModelForDisassembly(art);
            this._installNewModelGroup(art, 1.0, art.userData.blueprint.title, art.userData.blueprint.summary);
            this.audioManager.playMagicChime();
            if (this.speechManager) this.speechManager.speak(art.userData.blueprint.title);
            return;
        }

        const preset = AAA_MODEL_PRESETS[presetKey] || AAA_MODEL_PRESETS.robot;
        this.currentPresetKey = preset.id;
        document.querySelectorAll('[data-preset]').forEach((b) => {
            b.classList.toggle('active', b.getAttribute('data-preset') === preset.id);
        });
        this._updateAIPanel(`Đang nạp ${preset.title}...`, 'Đang giải mã hình học & chất liệu PBR...');
        try {
            const gltf = await this.gltfLoader.loadAsync(preset.file);
            if (loadId !== this.modelLoadId) {
                this._disposeModel(gltf.scene);
                return;
            }
            const normalized = normalizeLoadedModel(gltf.scene, preset.targetSize || 265);
            if (overrideShader) {
                this.currentShaderStyle = overrideShader;
            }
            this._installNewModelGroup(normalized, 1.0, preset.title, preset.desc);
            this._setupModelAnimations(gltf.animations);
            this.audioManager.playMagicChime();
            if (this.speechManager) {
                this.speechManager.speak(preset.title.replace(/^[^\p{L}\p{N}]+/u, ''));
            }
        } catch (err) {
            if (loadId !== this.modelLoadId) return;
            console.error('Error loading preset GLB:', preset.file, err);
            this._showStatusBanner(`Không thể tải mô hình ${preset.title}.`, 'orange', false);
        }
    }

    _restoreStanModel() {
        this._loadPresetModel('stan');
    }

    _rebuildAnimationButtonsForCurrentModel() {
        while (this.animationButtonsContainer.firstChild) {
            this.animationButtonsContainer.removeChild(this.animationButtonsContainer.firstChild);
        }
        this.animationActions = {};
        if (!this.pandaModel) return;

        if (this.pandaModel.userData.isProceduralAI) {
            PROCEDURAL_ACTION_LABELS.forEach((act) => {
                const btn = this._createStyledAnimButton(act.label, act.id);
                btn.addEventListener('click', () => {
                    this.pandaModel.userData.actionMode = act.id;
                    this._updateProceduralAnimButtonStyles(act.id);
                });
                this.animationButtonsContainer.appendChild(btn);
            });
            this._updateProceduralAnimButtonStyles(this.pandaModel.userData.actionMode || 'idle');
        }
    }

    _createStyledAnimButton(text, actionKey) {
        const button = document.createElement('button');
        button.dataset.actionName = actionKey;
        button.innerText = text;
        button.style.padding = '5px 10px';
        button.style.fontSize = '12px';
        button.style.backgroundColor = 'rgba(15, 23, 42, 0.85)';
        button.style.color = '#e2e8f0';
        button.style.border = '1px solid rgba(56, 189, 248, 0.4)';
        button.style.borderRadius = '6px';
        button.style.cursor = 'pointer';
        return button;
    }

    _updateProceduralAnimButtonStyles(activeId) {
        const buttons = this.animationButtonsContainer.children;
        for (let i = 0; i < buttons.length; i++) {
            const btn = buttons[i];
            const isActive = btn.dataset.actionName === activeId;
            btn.style.backgroundColor = isActive ? '#0284c7' : 'rgba(15, 23, 42, 0.85)';
            btn.style.color = isActive ? '#ffffff' : '#e2e8f0';
            btn.style.fontWeight = isActive ? '700' : '500';
        }
    }

    _toggleExplode(forceState = null) {
        if (!this.pandaModel || this.hubMode === 3) return;
        this.isExploded = forceState !== null ? forceState : !this.isExploded;
        this.targetExplode = this.isExploded ? 1.0 : 0.0;
        if (!this.isExploded) {
            this.grabbedPartMesh = null;
            clearManualOffsets(this.pandaModel);
        }
        const btn = document.getElementById('btn-fx-explode');
        btn.classList.toggle('active', this.isExploded);
        btn.innerText = this.isExploded ? 'Lắp lại' : 'Phân tách';
        this.audioManager.playExplodeSound(!this.isExploded);
        triggerPedestalShockwave(this.hologramPedestal);
        if (this.isExploded) {
            this._updateAIPanel(
                this.pandaModel.userData.blueprint?.title || 'Đã Phân Tách Linh Kiện',
                'Chụm tay vào từng mảnh rời để kéo di chuyển nó đi, hoặc chỉ ngón trỏ để AI soi chi tiết!'
            );
        } else {
            this._updateAIPanel(
                this.pandaModel.userData.blueprint?.title || 'Đã lắp ráp hoàn chỉnh',
                'Các linh kiện đã bay ghép khớp về nguyên khối.'
            );
        }
    }

    _toggleDissolve(forceState = null) {
        if (!this.pandaModel || this.hubMode === 3) return;
        const next = forceState !== null ? forceState : !this.isDissolved;
        this.isDissolved = next;
        const btn = document.getElementById('btn-fx-dissolve');
        btn.classList.toggle('active', next);
        btn.innerText = next ? 'Tái tạo mô hình' : 'Giải thể hạt';
        if (next) {
            this.dissolver.captureFromModel(this.pandaModel);
            this.dissolver.setDissolved(true);
            this.audioManager.playDissolveSound();
            this._updateAIPanel('Giải thể thành hạt năng lượng', 'Toàn bộ cấu trúc 3D đang tan xoáy thành hàng nghìn hạt ánh sáng!');
        } else {
            this.dissolver.setDissolved(false);
            this.audioManager.playMagicChime();
            this._updateAIPanel('Đang tái tạo từ hạt', 'Các hạt ánh sáng đang tụ ngược lại kết tinh thành mô hình 3D.');
        }
    }

    _resetCurrentScene() {
        if (this.hubMode === 4 || !this.renderer) return;
        if (this.hubMode === 3) {
            this.jarvisUniverse.targetScale = 1.0;
            this.jarvisUniverse.group.rotation.set(0, 0, 0);
            this.jarvisUniverse.morphTo(this.jarvisUniverse.currentShape);
            return;
        }
        if (this.pandaModel) clearManualOffsets(this.pandaModel);
        if (this.isExploded) this._toggleExplode(false);
        if (this.isDissolved) this._toggleDissolve(false);
        if (this.pandaModel) {
            this.pandaModel.scale.set(1, 1, 1);
            this.pandaModel.position.set(0, 0, 0);
            this.pandaModel.rotation.set(0, 0, 0);
        }
    }

    _getAnimationDisplayName(actionName) {
        return STAN_ANIM_LABELS[actionName] || actionName;
    }

    _setupModelAnimations(animations) {
        while (this.animationButtonsContainer.firstChild) {
            this.animationButtonsContainer.removeChild(this.animationButtonsContainer.firstChild);
        }
        this.animationMixer = new THREE.AnimationMixer(this.pandaModel);
        this.animationClips = animations || [];
        this.animationActions = {};
        if (this.animationClips.length > 0) {
            this.animationClips.forEach((clip, index) => {
                const action = this.animationMixer.clipAction(clip);
                const actionName = clip.name || `Động tác ${index + 1}`;
                this.animationActions[actionName] = action;
                const button = this._createStyledAnimButton(this._getAnimationDisplayName(actionName), actionName);
                button.addEventListener('click', () => this._playAnimation(actionName));
                this.animationButtonsContainer.appendChild(button);
            });
            let defaultName = Object.keys(this.animationActions)[0];
            const idleKey = Object.keys(this.animationActions).find((n) => n.toLowerCase().includes('idle'));
            if (idleKey) defaultName = idleKey;
            if (defaultName && this.animationActions[defaultName]) {
                this.currentAction = this.animationActions[defaultName];
                this.currentAction.reset().play();
                this._updateButtonStyles(defaultName);
            }
        } else {
            this.currentAction = null;
        }
    }

    _playAnimation(name) {
        if (!this.animationActions[name]) return;
        const newAction = this.animationActions[name];
        if (this.currentAction === newAction && newAction.isRunning()) return;
        if (this.currentAction) this.currentAction.fadeOut(0.4);
        newAction.reset().fadeIn(0.4).play();
        this.currentAction = newAction;
        this._updateButtonStyles(name);
    }

    _updateButtonStyles(activeName) {
        const buttons = this.animationButtonsContainer.children;
        for (let i = 0; i < buttons.length; i++) {
            const btn = buttons[i];
            const isActive = (btn.dataset.actionName || btn.innerText) === activeName;
            btn.style.backgroundColor = isActive ? '#0284c7' : 'rgba(15, 23, 42, 0.85)';
            btn.style.color = isActive ? '#ffffff' : '#e2e8f0';
            btn.style.fontWeight = isActive ? '700' : '500';
        }
    }

    async _openVideo(video, signal) {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera chưa khả dụng trong trình duyệt.');
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 30 } },
                audio: false,
            });
            signal?.throwIfAborted();
            video.srcObject = stream;
            await video.play();
            signal?.throwIfAborted();
            return stream;
        } catch (error) {
            stream?.getTracks().forEach((track) => track.stop());
            if (video.srcObject === stream) video.srcObject = null;
            if (error.name === "AbortError") throw error;
            throw new Error('Không mở được camera. Hãy kiểm tra quyền truy cập trong trình duyệt.');
        }
    }

    _stopCamera() {
        this.cameraStart?.abort();
        this.cameraStart = null;
        this.videoElement?.srcObject?.getTracks().forEach((track) => track.stop());
        if (this.videoElement) this.videoElement.srcObject = null;
        this.handTracking?.vision.close();
        this.handTracking = null;
        this.gameState = 'idle';
        if (this.hubMode === 1) {
            this._configureModelControls();
            if (['auto', 'explode'].includes(this.interactionMode)) this._setInteractionMode('rotate');
        }
        this._clearHands();
        this._setBackdropMode(this.darkSpaceMode);
        this._onResize();
        this.activeGestureStatus = '';
        this._updateInstructionText();
        const button = document.getElementById('btn-camera');
        button.setAttribute('aria-pressed', 'false');
        button.textContent = 'Bật cử chỉ tay';
    }

    async _toggleCamera() {
        if (this.hubMode === 4) return;
        const status = document.getElementById('device-status');
        if (this.cameraStart || this.videoElement.srcObject) {
            this._stopCamera();
            status.textContent = 'Camera đã tắt.';
            return;
        }
        const button = document.getElementById('btn-camera');
        const controller = new AbortController();
        this.cameraStart = controller;
        button.textContent = 'Hủy mở camera';
        status.textContent = 'Đang mở camera. Chọn Cho phép nếu trình duyệt hỏi.';
        try {
            const stream = await this._openVideo(this.videoElement, controller.signal);
            controller.signal.throwIfAborted();
            button.textContent = 'Tắt camera';
            button.setAttribute('aria-pressed', 'true');
            status.textContent = 'Đang khởi tạo nhận dạng tay…';
            for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => {
                if (this.videoElement.srcObject !== stream) return;
                this._stopCamera();
                status.textContent = 'Kết nối camera đã ngắt. Bật lại để tiếp tục.';
            }, { once: true });
            const frame = document.createElement('canvas');
            const context = frame.getContext('2d', { alpha: false });
            const detector = await openCameraVision('hands', controller.signal);
            if (controller.signal.aborted || this.videoElement.srcObject !== stream) {
                detector.close();
                return;
            }
            this.handTracking = { vision: detector, frame, context, videoTime: -1, nextSample: 0, lastSample: 0, errors: 0, busy: false };
            this.gameState = 'tracking';
            if (this.hubMode === 1) this._configureModelControls();
            this._setBackdropMode(this.darkSpaceMode);
            this._onResize();
            this._updateInstructionText();
            button.textContent = 'Tắt cử chỉ tay';
            status.textContent = 'Đã bật nhận dạng tay.';
        } catch (error) {
            if (controller.signal.aborted) return;
            this._stopCamera();
            status.textContent = error.message || 'Chưa bật được cử chỉ tay.';
        } finally {
            if (this.cameraStart === controller) this.cameraStart = null;
        }
    }

    _updateMicButton(message = '') {
        const button = document.getElementById('btn-mic');
        const active = this.speechManager.shouldRestart;
        button.setAttribute('aria-pressed', String(active));
        button.textContent = active ? 'Tắt micro' : 'Bật micro';
        if (message) document.getElementById('device-status').textContent = message;
        this.speechBubble.dataset.active = String(this.isSpeechActive);
    }

    _landmarkToScreen(lm, videoParams, canvasWidth, canvasHeight) {
        const origX = lm.x * videoParams.videoNaturalWidth;
        const origY = lm.y * videoParams.videoNaturalHeight;
        const nx = (origX - videoParams.offsetX) / videoParams.visibleWidth;
        const ny = (origY - videoParams.offsetY) / videoParams.visibleHeight;
        return {
            x: (1 - nx) * canvasWidth - canvasWidth / 2,
            y: (1 - ny) * canvasHeight - canvasHeight / 2,
        };
    }

    async _sampleHands() {
        const tracking = this.handTracking;
        const video = this.videoElement;
        const now = performance.now();
        if (tracking.lastSample && now - tracking.lastSample > 500) this._clearHands();
        if (tracking.busy || now < tracking.nextSample || video.readyState < 2 || !video.videoWidth || video.currentTime === tracking.videoTime) return;
        tracking.videoTime = video.currentTime;
        tracking.busy = true;
        try {
            const { frame, context, vision } = tracking;
            const scale = Math.min(1, (this.touchControls ? 384 : 480) / Math.max(video.videoWidth, video.videoHeight));
            const width = Math.max(1, Math.round(video.videoWidth * scale));
            const height = Math.max(1, Math.round(video.videoHeight * scale));
            if (frame.width !== width) frame.width = width;
            if (frame.height !== height) frame.height = height;
            context.drawImage(video, 0, 0, width, height);
            const { landmarks } = await vision.analyze(frame, now);
            if (this.handTracking !== tracking || document.hidden) return;
            tracking.errors = 0;
            tracking.lastSample = now;
            this._applyHandLandmarks(landmarks);
        } catch (error) {
            if (this.handTracking !== tracking || ++tracking.errors < 3) return;
            this._stopCamera();
            document.getElementById('device-status').textContent = 'Nhận dạng tay bị gián đoạn. Hãy bật lại cử chỉ tay.';
            console.warn('Hand detection stopped:', error);
        } finally {
            const fallback = !tracking.vision.worker;
            tracking.nextSample = now + Math.max(fallback ? 83 : 33, (performance.now() - now) * (fallback ? 4 : 1));
            tracking.busy = false;
        }
    }

    _clearHands() {
        if (this.handTracking) this.handTracking.lastSample = 0;
        for (const hand of this.hands) {
            hand.landmarks = null;
            hand.prevPinch = hand.isPinching = hand.prevFist = hand.isFist = false;
            hand.lineGroup.visible = false;
        }
        this.lastLandmarkPositions = [[], []];
        this.grabbingHandIndex = this.rotateHandIndex = -1;
        this.rotateLastHandPos = null;
        this.pickedUpModel = this.grabbedPartMesh = null;
    }

    _applyHandLandmarks(landmarks) {
        const videoParams = this._getVisibleVideoParameters();
        if (!videoParams) return;
        const canvasWidth = this.studioWidth;
        const canvasHeight = this.studioHeight;

        for (let i = 0; i < this.hands.length; i++) {
            const hand = this.hands[i];
            if (landmarks[i]) {
                const raw = landmarks[i];
                if (!this.lastLandmarkPositions[i] || this.lastLandmarkPositions[i].length !== raw.length) {
                    this.lastLandmarkPositions[i] = raw.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }));
                }
                const smoothed = this.lastLandmarkPositions[i];
                const alpha = 0.74;
                const invAlpha = 1 - alpha;
                for (let k = 0; k < raw.length; k++) {
                    smoothed[k].x = alpha * raw[k].x + invAlpha * smoothed[k].x;
                    smoothed[k].y = alpha * raw[k].y + invAlpha * smoothed[k].y;
                    smoothed[k].z = alpha * raw[k].z + invAlpha * smoothed[k].z;
                }
                hand.landmarks = smoothed;

                const palmPt = this._landmarkToScreen(smoothed[9], videoParams, canvasWidth, canvasHeight);
                hand.anchorPos.set(palmPt.x, palmPt.y, 1);

                const thumbScr = this._landmarkToScreen(smoothed[4], videoParams, canvasWidth, canvasHeight);
                const indexScr = this._landmarkToScreen(smoothed[8], videoParams, canvasWidth, canvasHeight);
                hand.indexTipScreen.set(indexScr.x, indexScr.y);

                hand.prevPinch = hand.isPinching;
                hand.prevFist = hand.isFist;

                // Distance-invariant hand size (wrist[0] to middle_mcp[9])
                const palmSize = Math.max(0.04, Math.hypot(smoothed[9].x - smoothed[0].x, smoothed[9].y - smoothed[0].y));
                const w = smoothed[0];
                // Compare outer fingers (middle, ring, pinky) + index tip vs MCP distance to wrist
                const outerPairs = [[12, 9], [16, 13], [20, 17]];
                let outerCurled = 0;
                for (const [tipIdx, mcpIdx] of outerPairs) {
                    const dTipW = Math.hypot(smoothed[tipIdx].x - w.x, smoothed[tipIdx].y - w.y);
                    const dMcpW = Math.hypot(smoothed[mcpIdx].x - w.x, smoothed[mcpIdx].y - w.y);
                    if (dTipW < dMcpW * 1.18) outerCurled++;
                }
                const dIdxTipW = Math.hypot(smoothed[8].x - w.x, smoothed[8].y - w.y);
                const dIdxMcpW = Math.hypot(smoothed[5].x - w.x, smoothed[5].y - w.y);
                const indexCurled = dIdxTipW < dIdxMcpW * 1.28;

                // Fist takes priority over Pinch so thumb near curled index NEVER hijacks rotation into drag!
                hand.isFist = (outerCurled >= 2 && indexCurled) || outerCurled === 3;

                // Use different thresholds to keep pinch detection stable near the boundary.
                const pinchNorm = Math.hypot(smoothed[4].x - smoothed[8].x, smoothed[4].y - smoothed[8].y) / palmSize;
                hand.isPinching = !hand.isFist && pinchNorm < (hand.prevPinch ? .68 : .46);
                if (hand.isPinching) {
                    hand.pinchPointScreen.set((thumbScr.x + indexScr.x) * 0.5, (thumbScr.y + indexScr.y) * 0.5);
                }

                if (this.showHandSkeleton && this.hubMode !== 4) {
                    this._updateHandLines(i, smoothed, videoParams, canvasWidth, canvasHeight);
                } else if (hand.lineGroup) {
                    hand.lineGroup.visible = false;
                }
            } else {
                if (this.grabbingHandIndex === i) {
                    this.grabbingHandIndex = -1;
                    this.pickedUpModel = null;
                    this.grabbedPartMesh = null;
                }
                if (this.rotateHandIndex === i) {
                    this.rotateHandIndex = -1;
                    this.rotateLastHandPos = null;
                }
                if (hand.landmarks) this.lastLandmarkPositions[i] = [];
                hand.landmarks = null;
                hand.isPinching = false;
                hand.isFist = false;
                hand.prevPinch = false;
                hand.prevFist = false;
                if (hand.lineGroup) hand.lineGroup.visible = false;
            }
        }

        if (this.hubMode === 1) {
            this._processUnifiedModelGestures(canvasWidth, canvasHeight);
        }
    }

    _beginGrabOrPartDrag(handIndex, screenPt, canvasWidth, canvasHeight) {
        if (!this.pandaModel) return;
        this.grabbingHandIndex = handIndex;
        this.grabbedPartMesh = null;
        this.pickedUpModel = null;

        // If model is exploded (or in explode mode), allow grabbing & dragging an individual separated part!
        if (this.isExploded || this.targetExplode > 0.15) {
            const ndc = new THREE.Vector2(screenPt.x / (canvasWidth / 2), screenPt.y / (canvasHeight / 2));
            const hit = findPartAtScreenPoint(this.pandaModel, this.raycaster, ndc, this.camera);
            if (hit && hit.mesh && hit.mesh.userData.partInfo) {
                this.grabbedPartMesh = hit.mesh;
                const worldPos = new THREE.Vector3();
                hit.mesh.getWorldPosition(worldPos);
                this.grabbedPartDepth = worldPos.z;
                const pointerWorld = this.screenToWorldAtZ(screenPt.x, screenPt.y, this.grabbedPartDepth);
                this.partDragOffset.subVectors(worldPos, pointerWorld);
                this._updateAIPanel(
                    this.pandaModel.userData.blueprint?.title || 'Đang Kéo Linh Kiện',
                    'Thả tay để đặt bộ phận ở vị trí mới (nói "lắp lại" hoặc khép 2 tay để lắp ghép).',
                    hit.info
                );
                return;
            }
        }

        // Otherwise grab the whole 3D model
        this.pickedUpModel = this.pandaModel;
        this.modelGrabStartDepth = this.pickedUpModel.position.z;
        const pointerWorld = this.screenToWorldAtZ(screenPt.x, screenPt.y, this.modelGrabStartDepth);
        this.modelDragOffset.subVectors(this.pickedUpModel.position, pointerWorld);
    }

    _continueGrabOrPartDrag(screenPt) {
        if (this.grabbedPartMesh && this.grabbedPartMesh.parent) {
            const info = this.grabbedPartMesh.userData.partInfo;
            const targetWorld = this.screenToWorldAtZ(screenPt.x, screenPt.y, this.grabbedPartDepth).add(this.partDragOffset);
            const targetLocal = this.grabbedPartMesh.parent.worldToLocal(targetWorld.clone());
            // Update manualOffset so applyExplode keeps the dragged part at the user's chosen spot!
            const base = info.baseLocalPos || info.basePos || new THREE.Vector3();
            const expVec = info.explodeOffset || info.explodeVec || new THREE.Vector3();
            const explodedBase = base.clone().addScaledVector(expVec, this.currentExplode);
            info.manualOffset.subVectors(targetLocal, explodedBase);
            this.grabbedPartMesh.position.copy(targetLocal);
            this.audioManager.playInteractionClickSound();
        } else if (this.pickedUpModel) {
            const targetWorld = this.screenToWorldAtZ(screenPt.x, screenPt.y, this.modelGrabStartDepth).add(this.modelDragOffset);
            this.pickedUpModel.position.copy(targetWorld);
            this.audioManager.playInteractionClickSound();
        }
    }

    _processUnifiedModelGestures(canvasWidth, canvasHeight) {
        const h0 = this.hands[0];
        const h1 = this.hands[1];
        const v0 = Boolean(h0 && h0.landmarks);
        const v1 = Boolean(h1 && h1.landmarks);

        // Explicit Animate scroll mode
        if (this.interactionMode === 'animate' && this.pandaModel) {
            for (let i = 0; i < 2; i++) {
                const h = this.hands[i];
                if (!h.landmarks) continue;
                if (h.isPinching) {
                    if (!h.prevPinch && this.animationControlHandIndex === -1) {
                        this.animationControlHandIndex = i;
                        this.animationControlInitialPinchY = h.pinchPointScreen.y;
                    } else if (this.animationControlHandIndex === i && this.animationControlInitialPinchY !== null) {
                        const deltaY = h.pinchPointScreen.y - this.animationControlInitialPinchY;
                        if (Math.abs(deltaY) > this.animationScrollThreshold) {
                            if (this.pandaModel.userData.isProceduralAI) {
                                const cur = this.pandaModel.userData.actionMode || 'idle';
                                const idx = PROCEDURAL_ACTION_LABELS.findIndex((a) => a.id === cur);
                                const nextIdx = deltaY < 0
                                    ? (idx + 1) % PROCEDURAL_ACTION_LABELS.length
                                    : (idx - 1 + PROCEDURAL_ACTION_LABELS.length) % PROCEDURAL_ACTION_LABELS.length;
                                const nextId = PROCEDURAL_ACTION_LABELS[nextIdx].id;
                                this.pandaModel.userData.actionMode = nextId;
                                this._updateProceduralAnimButtonStyles(nextId);
                            } else {
                                const names = Object.keys(this.animationActions);
                                if (names.length > 0) {
                                    let curIdx = names.findIndex((n) => this.animationActions[n] === this.currentAction);
                                    if (curIdx < 0) curIdx = 0;
                                    const nextIdx = deltaY < 0 ? (curIdx + 1) % names.length : (curIdx - 1 + names.length) % names.length;
                                    this._playAnimation(names[nextIdx]);
                                }
                            }
                            this.animationControlInitialPinchY = h.pinchPointScreen.y;
                            this.audioManager.playInteractionClickSound();
                        }
                    }
                } else if (h.prevPinch && this.animationControlHandIndex === i) {
                    this.animationControlHandIndex = -1;
                    this.animationControlInitialPinchY = null;
                }
            }
            return;
        }

        // AUTO & EXPLODE / SCALE / DRAG / ROTATE UNIFIED HAND CONTROL:
        // 1) Two hands both PINCHING => Scale (Thu phóng)
        if (v0 && v1 && h0.isPinching && h1.isPinching && (this.interactionMode === 'auto' || this.interactionMode === 'scale')) {
            this.grabbingHandIndex = -1;
            this.pickedUpModel = null;
            this.grabbedPartMesh = null;
            this.explodeInitDist = null;
            this._setGestureHint('🤏2 Tay Chụm: Thu / Phóng mô hình');
            if (this.pandaModel) {
                const dist = h0.pinchPointScreen.distanceTo(h1.pinchPointScreen);
                if (this.scaleInitialPinchDistance === null) {
                    this.scaleInitialPinchDistance = dist;
                    this.scaleInitialModelScale = this.pandaModel.scale.clone();
                } else {
                    const ratio = dist / Math.max(40, this.scaleInitialPinchDistance);
                    const nextS = Math.max(0.28, Math.min(3.5, this.scaleInitialModelScale.x * ratio));
                    this.pandaModel.scale.set(nextS, nextS, nextS);
                }
            }
            return;
        } else {
            this.scaleInitialPinchDistance = null;
            this.scaleInitialModelScale = null;
        }

        // 2) Two hands OPEN PALMS (moving outward/inward > 38px) => Explode / Reassemble (Phân tách / Lắp lại)
        if (v0 && v1 && !h0.isPinching && !h1.isPinching && !h0.isFist && !h1.isFist && (this.interactionMode === 'auto' || this.interactionMode === 'explode')) {
            if (this.pandaModel) {
                const dist = h0.anchorPos.distanceTo(h1.anchorPos);
                if (this.explodeInitDist === null) {
                    this.explodeInitDist = dist;
                    this.explodeInitFactor = this.targetExplode;
                } else {
                    const delta = dist - this.explodeInitDist;
                    if (Math.abs(delta) > 36) {
                        this._setGestureHint('🖐️Mở / Khép 2 Tay: Phân tách & Lắp ghép');
                        this.targetExplode = Math.max(0, Math.min(1.5, this.explodeInitFactor + delta / 220));
                        const nowExp = this.targetExplode > 0.15;
                        if (nowExp !== this.isExploded) {
                            this.isExploded = nowExp;
                            const btn = document.getElementById('btn-fx-explode');
                            btn.classList.toggle('active', nowExp);
                            btn.innerText = nowExp ? 'Lắp lại' : 'Phân tách';
                            this.audioManager.playExplodeSound(!nowExp);
                            if (!nowExp) clearManualOffsets(this.pandaModel);
                        }
                    }
                }
            }
            return;
        } else {
            this.explodeInitDist = null;
        }

        // 3) Single hand PINCHING => Grab & Drag model (OR grab & drag individual separated part when exploded!)
        const pinchingIdx = (v0 && h0.isPinching) ? 0 : ((v1 && h1.isPinching) ? 1 : -1);
        if (pinchingIdx !== -1) {
            const pHand = this.hands[pinchingIdx];
            if (this.interactionMode === 'rotate') {
                this._setGestureHint('Đang chụm xoay mô hình');
                if (this.rotateHandIndex !== pinchingIdx) {
                    this.rotateHandIndex = pinchingIdx;
                    this.rotateLastHandPos = pHand.pinchPointScreen.clone();
                } else if (this.pandaModel && this.rotateLastHandPos) {
                    const dx = pHand.pinchPointScreen.x - this.rotateLastHandPos.x;
                    const dy = pHand.pinchPointScreen.y - this.rotateLastHandPos.y;
                    this.pandaModel.rotation.y += dx * 0.022;
                    this.pandaModel.rotation.x -= dy * 0.016;
                    this.rotateLastHandPos.copy(pHand.pinchPointScreen);
                }
            } else {
                this._setGestureHint(this.isExploded ? 'Đang chụm kéo linh kiện rời' : 'Đang chụm kéo di chuyển mô hình');
                if (this.grabbingHandIndex !== pinchingIdx) {
                    this._beginGrabOrPartDrag(pinchingIdx, pHand.pinchPointScreen, canvasWidth, canvasHeight);
                } else {
                    this._continueGrabOrPartDrag(pHand.pinchPointScreen);
                }
            }
            return;
        } else {
            this.grabbingHandIndex = -1;
            this.pickedUpModel = null;
            this.grabbedPartMesh = null;
            if (this.interactionMode === 'rotate') {
                this.rotateHandIndex = -1;
                this.rotateLastHandPos = null;
            }
        }

        // 4) Single hand FIST => Rotate 3D model smoothly & responsively!
        const fistIdx = (v0 && h0.isFist) ? 0 : ((v1 && h1.isFist) ? 1 : -1);
        if (fistIdx !== -1 && (this.interactionMode === 'auto' || this.interactionMode === 'rotate') && this.pandaModel) {
            const fHand = this.hands[fistIdx];
            this._setGestureHint('Nắm tay: Đang xoay 360°');
            if (this.rotateHandIndex !== fistIdx) {
                this.rotateHandIndex = fistIdx;
                this.rotateLastHandPos = new THREE.Vector2(fHand.anchorPos.x, fHand.anchorPos.y);
            } else if (this.rotateLastHandPos) {
                const dx = fHand.anchorPos.x - this.rotateLastHandPos.x;
                const dy = fHand.anchorPos.y - this.rotateLastHandPos.y;
                if (Math.hypot(dx, dy) > 0.6) {
                    const ryDelta = dx * 0.024;
                    const rxDelta = -dy * 0.018;
                    this.pandaModel.rotation.y += ryDelta;
                    this.pandaModel.rotation.x += rxDelta;
                    this.rotVelY = ryDelta * 0.55;
                    this.rotVelX = rxDelta * 0.55;
                }
                this.rotateLastHandPos.set(fHand.anchorPos.x, fHand.anchorPos.y);
            }
            return;
        } else {
            this.rotateHandIndex = -1;
            this.rotateLastHandPos = null;
        }

        // 5) Open single hand pointing => Throttled AI Raycast inspect (~7Hz max to keep 60fps!)
        const pointerHand = v0 ? h0 : (v1 ? h1 : null);
        if (pointerHand && this.pandaModel) {
            this._setGestureHint('Tay mở: Chụm để kéo • Nắm để xoay • Chỉ ngón trỏ để soi');
            const nowMs = performance.now();
            const movedPx = Math.hypot(
                pointerHand.indexTipScreen.x - this.lastInspectPos.x,
                pointerHand.indexTipScreen.y - this.lastInspectPos.y
            );
            if (nowMs - this.lastInspectMs > 140 && movedPx > 8) {
                this.lastInspectMs = nowMs;
                this.lastInspectPos.copy(pointerHand.indexTipScreen);
                const ndc = new THREE.Vector2(
                    pointerHand.indexTipScreen.x / (canvasWidth / 2),
                    pointerHand.indexTipScreen.y / (canvasHeight / 2)
                );
                const hit = findPartAtScreenPoint(
                    this.pandaModel,
                    this.raycaster,
                    ndc,
                    this.camera,
                    !(this.isExploded || this.interactionMode === 'explode')
                );
                if (hit && hit.info && hit.info.name !== this.lastInspectedName) {
                    this.lastInspectedName = hit.info.name;
                    this._updateAIPanel(
                        this.pandaModel.userData.blueprint?.title || 'Soi Linh Kiện 3D',
                        this.isExploded ? 'Chụm tay vào linh kiện này để kéo di chuyển nó đi!' : 'Xòe 2 tay kéo ra để tách rời các linh kiện!',
                        hit.info
                    );
                }
            }
        } else if (!v0 && !v1) {
            this._setGestureHint('');
        }
    }

    _setGestureHint(text) {
        if (!this.instructionTextElement || this.activeGestureStatus === text) return;
        this.activeGestureStatus = text;
        if (text) {
            this.instructionTextElement.innerText = text;
        } else {
            this._updateInstructionText();
        }
    }

    _updateHandLines(handIndex, landmarks, videoParams, canvasWidth, canvasHeight) {
        const hand = this.hands[handIndex];
        const lineGroup = hand.lineGroup;
        const mat = handIndex === 0 ? this.fingertipMaterialHand1 : this.fingertipMaterialHand2;
        if (mat) {
            mat.opacity = (hand.isPinching || hand.isFist) ? this.fingertipGrabOpacity : this.fingertipDefaultOpacity;
        }
        if (!landmarks || !landmarks.length) {
            lineGroup.visible = false;
            return;
        }

        const zPlane = 260;
        const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
        const worldHeightAtZ = 2 * Math.tan(fovRad / 2) * (this.camera.position.z - zPlane);
        const worldWidthAtZ = worldHeightAtZ * (canvasWidth / Math.max(1, canvasHeight));
        const halfW = canvasWidth * 0.5;
        const halfH = canvasHeight * 0.5;

        const ptsCache = hand.points3DCache;
        for (let k = 0; k < landmarks.length; k++) {
            const p = this._landmarkToScreen(landmarks[k], videoParams, canvasWidth, canvasHeight);
            ptsCache[k].set(
                (p.x / halfW) * (worldWidthAtZ * 0.5),
                (p.y / halfH) * (worldHeightAtZ * 0.5),
                zPlane
            );
        }

        const buf = hand.linePosBuf;
        for (let c = 0; c < this.handConnections.length; c++) {
            const p1 = ptsCache[this.handConnections[c][0]];
            const p2 = ptsCache[this.handConnections[c][1]];
            const off = c * 6;
            buf[off] = p1.x; buf[off + 1] = p1.y; buf[off + 2] = p1.z;
            buf[off + 3] = p2.x; buf[off + 4] = p2.y; buf[off + 5] = p2.z;
        }
        hand.lineGeo.attributes.position.needsUpdate = true;

        const pulse = (hand.isPinching || hand.isFist)
            ? this.pulseBaseScale + ((1 + Math.sin(this.clock.elapsedTime * this.grabbingPulseSpeed)) * 0.5) * this.grabbingPulseAmplitude
            : 1;

        for (let d = 0; d < this.fingertipLandmarkIndices.length; d++) {
            const lmIdx = this.fingertipLandmarkIndices[d];
            const mesh = hand.dotMeshes[d];
            const pos = ptsCache[lmIdx];
            if (mesh && pos) {
                mesh.position.set(pos.x, pos.y, zPlane + 1);
                mesh.scale.set(pulse, pulse, 1);
            }
        }

        if (hand.palmReticle && ptsCache[9]) {
            hand.palmReticle.position.set(ptsCache[9].x, ptsCache[9].y, zPlane - 1);
            const rScale = (hand.isPinching || hand.isFist) ? 1.25 : 0.95;
            hand.palmReticle.scale.setScalar(rScale);
            hand.palmReticle.children[0].rotation.z = this.clock.elapsedTime * 2.1;
            hand.palmReticle.children[1].rotation.z = -this.clock.elapsedTime * 1.4;
            if (hand.palmMat) {
                if (hand.isFist) hand.palmMat.color.setHex(0xec4899);
                else if (hand.isPinching) hand.palmMat.color.setHex(0xfbbf24);
                else hand.palmMat.color.setHex(handIndex === 0 ? 0x22d3ee : 0xa855f7);
            }
        }
        lineGroup.visible = true;
    }

    _getVisibleVideoParameters() {
        if (!this.videoElement || this.videoElement.videoWidth === 0 || this.videoElement.videoHeight === 0) return null;
        const vW = this.videoElement.videoWidth;
        const vH = this.videoElement.videoHeight;
        const rW = this.studioWidth;
        const rH = this.studioHeight;
        if (!vW || !vH || !rW || !rH) return null;
        if (!this.cameraBackground) {
            return { offsetX: 0, offsetY: 0, visibleWidth: vW, visibleHeight: vH, videoNaturalWidth: vW, videoNaturalHeight: vH };
        }

        const videoAR = vW / vH;
        const renderAR = rW / rH;
        if (videoAR > renderAR) {
            const scale = rH / vH;
            const croppedX = (vW * scale - rW) / scale;
            return { offsetX: croppedX / 2, offsetY: 0, visibleWidth: vW - croppedX, visibleHeight: vH, videoNaturalWidth: vW, videoNaturalHeight: vH };
        }
        const scale = rW / vW;
        const croppedY = (vH * scale - rH) / scale;
        return { offsetX: 0, offsetY: croppedY / 2, visibleWidth: vW, visibleHeight: vH - croppedY, videoNaturalWidth: vW, videoNaturalHeight: vH };
    }

    _setInteractionMode(mode) {
        if (!MODE_LABELS[mode]) return;
        this.interactionMode = mode;
        this.grabbingHandIndex = -1;
        this.pickedUpModel = null;
        this.grabbedPartMesh = null;
        this.rotateHandIndex = -1;
        this.rotateLastHandPos = null;
        this.scaleInitialPinchDistance = null;
        this.scaleInitialModelScale = null;

        const handColor = MODE_LABELS[mode].hand;
        if (this.fingertipMaterialHand1) this.fingertipMaterialHand1.color.set(handColor);
        if (this.fingertipMaterialHand2) this.fingertipMaterialHand2.color.set(handColor);

        this._updateInteractionModeButtonStyles();
        if (this.animationButtonsContainer) {
            this.animationButtonsContainer.style.display = mode === 'animate' ? 'flex' : 'none';
        }
        this._updateInstructionText();
    }

    _updateInteractionModeButtonStyles() {
        for (const [key, button] of Object.entries(this.interactionModeButtons)) {
            const active = key === this.interactionMode;
            button.classList.toggle('studio-active', active);
            button.setAttribute('aria-pressed', String(active));
        }
    }

    _updateInstructionText() {
        if (!this.instructionTextElement) return;
        if (this.hubMode === 3 && this.gameState === 'tracking') {
            this.instructionTextElement.textContent = 'Đưa tay vào khung camera · Nắm tay và di chuyển để xoay · Dùng hai tay để thu phóng';
        } else if (this.touchControls) {
            this.instructionTextElement.textContent = 'Kéo một ngón để xoay · Chụm hoặc tách hai ngón để thu phóng';
        } else {
            this.instructionTextElement.textContent = 'Kéo để xoay · Giữ Shift và kéo để dịch · Cuộn để thu phóng';
        }
    }

    _setupSpeechRecognition() {
        this.speechManager = new SpeechManager(
            (finalText, interimText) => {
                if (!this.speechBubble) return;
                clearTimeout(this.speechBubbleTimeout);
                if (finalText) {
                    this.speechBubble.textContent = finalText;
                    this.speechBubble.style.opacity = '1';
                    this.speechBubbleTimeout = setTimeout(() => {
                        this.speechBubble.textContent = 'Đang nghe…';
                        this.speechBubble.style.opacity = '0.7';
                    }, 2600);
                } else if (interimText) {
                    this.speechBubble.textContent = interimText;
                    this.speechBubble.style.opacity = '1';
                }
            },
            (isActive) => {
                this.isSpeechActive = isActive;
                this._updateMicButton(isActive ? 'Micro đang nghe.' : '');
            },
            (cmd) => {
                if (cmd.startsWith('hub:')) {
                    const num = Number(cmd.split(':')[1]);

                    this.enterHubMode(num);
                } else if (cmd.startsWith('jarvis:')) {
                    const shape = cmd.split(':')[1];

                    if (this.hubMode !== 3) this.enterHubMode(3);
                    if (this.hubMode === 3) this._selectJarvisShape(shape);
                } else if (cmd.startsWith('shader:')) {
                    this._setShaderStyle(cmd.split(':')[1]);
                } else if (cmd === 'explode') {
                    this._toggleExplode(true);
                } else if (cmd === 'assemble') {
                    this._toggleExplode(false);
                } else if (cmd === 'dissolve') {
                    this._toggleDissolve(true);
                } else if (cmd === 'reform') {
                    this._toggleDissolve(false);
                } else if (cmd === 'reset') {
                    this._resetCurrentScene();
                } else if (MODE_LABELS[cmd]) {
                    this._setInteractionMode(cmd);
                }
            },
            (creativePrompt) => this._generateAIArtwork(creativePrompt)
        );
        this.speechManager.onError = (message) => this._updateMicButton(message);
    }

    _setupDragAndDrop() {
        this.renderDiv.addEventListener('dragover', (event) => {
            if (this.hubMode !== 1 || event.target.closest('dialog')) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
        });
        this.renderDiv.addEventListener('drop', (event) => {
            if (this.hubMode !== 1 || event.target.closest('dialog')) return;
            event.preventDefault();
            if (event.dataTransfer.files.length) this._loadDroppedModel([...event.dataTransfer.files]);
        });
    }

    _setupMouseControls() {
        let isDragging = false;
        let dragMode = 'rotate';
        let prevX = 0;
        let prevY = 0;
        const surface = document.getElementById('studio-surface');
        const touches = new Map();
        let pinchDistance = 0;
        const fingerDistance = () => {
            const [a, b] = touches.values();
            return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
        };
        surface.addEventListener('keydown', (event) => {
            const key = event.key;
            if (key === '+' || key === '=' || key === '-') this._zoomView(key === '-' ? .9 : 1.1);
            else if (key === '0') this._resetCurrentScene();
            else if (key.startsWith('Arrow')) {
                const object = this.hubMode === 3 ? this.jarvisUniverse?.group : this.pandaModel;
                if (!object) return;
                if (key === 'ArrowLeft') object.rotation.y -= .12;
                if (key === 'ArrowRight') object.rotation.y += .12;
                if (key === 'ArrowUp') object.rotation.x -= .12;
                if (key === 'ArrowDown') object.rotation.x += .12;
            } else return;
            event.preventDefault();
        });

        this.renderDiv.addEventListener('contextmenu', (e) => {
            if (this.hubMode !== 4 && !e.target.closest('button, input, select, dialog, .floating-panel')) e.preventDefault();
        });

        surface.addEventListener('pointerdown', (e) => {
            if (this.hubMode === 4 || !this.renderer) return;
            if (e.pointerType === 'touch') {
                touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
                surface.setPointerCapture(e.pointerId);
                if (touches.size > 1) {
                    pinchDistance = fingerDistance();
                    isDragging = false;
                    return;
                }
            }
            if (!e.isPrimary) return;
            isDragging = true;
            dragMode = e.button === 2 || e.shiftKey || (this.hubMode === 1 && this.interactionMode === 'drag') ? 'pan'
                : this.hubMode === 1 && this.interactionMode === 'scale' ? 'zoom' : 'rotate';
            prevX = e.clientX;
            prevY = e.clientY;
        });

        window.addEventListener('pointermove', (e) => {
            if (touches.has(e.pointerId)) {
                touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
                const distance = fingerDistance();
                if (distance && pinchDistance && this.hubMode !== 4) this._zoomView(distance / pinchDistance);
                pinchDistance = distance;
                if (touches.size > 1) return;
            }
            if (!isDragging || this.hubMode === 4 || !e.isPrimary) {
                if (e.target === surface && e.pointerType === 'mouse' && this.hubMode === 1 && this.isExploded && this.pandaModel && this.gameState !== 'tracking') {
                    const now = performance.now();
                    if (now - this.lastInspectMs >= 100) {
                        this.lastInspectMs = now;
                        const rect = this.renderDiv.getBoundingClientRect();
                        const ndc = new THREE.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, 1 - (e.clientY - rect.top) / rect.height * 2);
                        const part = findPartAtScreenPoint(this.pandaModel, this.raycaster, ndc, this.camera, true);
                        this._updateAIPanel(this.modelTitle, this.modelSummary, part?.info);
                    }
                }
                return;
            }
            const dx = e.clientX - prevX;
            const dy = e.clientY - prevY;
            prevX = e.clientX;
            prevY = e.clientY;

            const activeObj = this.hubMode === 3 ? this.jarvisUniverse?.group : this.pandaModel;
            if (!activeObj) return;

            if (dragMode === 'zoom') {
                this._zoomView(Math.exp(-dy * .012));
            } else if (dragMode === 'pan') {
                activeObj.position.x += dx * 0.85;
                activeObj.position.y -= dy * 0.85;
            } else {
                const ryD = dx * 0.01;
                const rxD = dy * 0.008;
                activeObj.rotation.y += ryD;
                activeObj.rotation.x += rxD;
                if (this.hubMode !== 3) {
                    this.rotVelY = ryD * 0.6;
                    this.rotVelX = rxD * 0.6;
                }
            }
        });

        const finishPointer = (e) => {
            if (e) touches.delete(e.pointerId);
            else touches.clear();
            pinchDistance = touches.size > 1 ? fingerDistance() : 0;
            if (e && !e.isPrimary) return;
            isDragging = false;
        };
        window.addEventListener('pointerup', finishPointer);
        window.addEventListener('pointercancel', finishPointer);
        window.addEventListener('blur', () => finishPointer());

        surface.addEventListener('wheel', (event) => {
            if (this.hubMode === 4) return;
            event.preventDefault();
            this._zoomView(event.deltaY < 0 ? 1.08 : .92);
        }, { passive: false });
    }

    _zoomView(factor) {
        if (this.hubMode === 3 && this.jarvisUniverse) {
            this.jarvisUniverse.targetScale = THREE.MathUtils.clamp(this.jarvisUniverse.targetScale * factor, .45, 2.2);
        } else if (this.hubMode === 1 && this.pandaModel) {
            this.pandaModel.scale.setScalar(THREE.MathUtils.clamp(this.pandaModel.scale.x * factor, .28, 3.5));
        }
    }

    async _loadDroppedModel(files) {
        const file = files.find((entry) => /\.(glb|gltf)$/i.test(entry.name));
        if (!file) {
            this._showStatusBanner('Chọn tệp .glb hoặc .gltf để mở mô hình.', 'orange');
            return;
        }
        if (files.reduce((total, entry) => total + entry.size, 0) > 200 * 1024 * 1024) {
            this._showStatusBanner('Tổng dung lượng mô hình cần dưới 200 MB.', 'orange');
            return;
        }
        const id = ++this.modelLoadId;
        const manager = new THREE.LoadingManager();
        const resources = new Map();
        const urls = new Map();
        for (const entry of files) {
            if (entry !== file) resources.set(entry.name, entry);
        }
        manager.setURLModifier((url) => {
            if (/^(data|blob):/i.test(url)) return url;
            const name = decodeURIComponent(new URL(url, location.href).pathname.split('/').at(-1));
            const resource = resources.get(name);
            if (!resource) throw new Error('Thiếu tệp đi kèm ' + name + '. Chọn cùng với tệp .gltf.');
            if (!urls.has(resource)) urls.set(resource, URL.createObjectURL(resource));
            return urls.get(resource);
        });
        this._updateAIPanel('Đang nạp mô hình', file.name);
        try {
            const content = /\.glb$/i.test(file.name) ? await file.arrayBuffer() : await file.text();
            // Use the normal Draco loader for compressed buffers; its decoder files are served locally.
            const loader = this._createGltfLoader(manager);
            const gltf = await loader.parseAsync(content, '');
            if (id !== this.modelLoadId) {
                this._disposeModel(gltf.scene);
                return;
            }
            const normalized = normalizeLoadedModel(gltf.scene, 265);
            this._installNewModelGroup(normalized, 1, file.name, 'Mô hình từ thiết bị.');
            this._setupModelAnimations(gltf.animations);
            document.querySelectorAll('[data-preset]').forEach((button) => button.classList.remove('active'));
            document.getElementById('model-preset-select').value = '';
        } catch (error) {
            if (id === this.modelLoadId) {
                this._updateAIPanel(this.modelTitle || 'Mô hình', this.modelSummary);
                this._showStatusBanner(error.message?.startsWith('Thiếu tệp') ? error.message : 'Chưa đọc được mô hình ' + file.name + '.', 'orange');
            }
        } finally {
            urls.forEach((url) => URL.revokeObjectURL(url));
        }
    }

    _saveSceneImage() {
        if (!this.renderer || this.hubMode === 4) return;
        const source = this.renderer.domElement;
        const canvas = document.createElement('canvas');
        canvas.width = source.width;
        canvas.height = source.height;
        const context = canvas.getContext('2d');
        const previous = this.pipeline.webcamEnabled;
        try {
            this.pipeline.webcamEnabled = false;
            this.pipeline.render(this.clock.elapsedTime);
            context.fillStyle = this.hubMode === 3 ? '#0c1618' : '#14211e';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(source, 0, 0);
            canvas.toBlob((blob) => {
                if (!blob) return;
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = 'omnilife-3d.png';
                link.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }, 'image/png');
        } finally {
            this.pipeline.webcamEnabled = previous;
        }
    }

    _showStatusBanner(message, color = 'white') {
        const banner = document.getElementById(this.hubMode === 4 ? 'workspace-message' : 'studio-message');
        banner.textContent = message;
        banner.classList.toggle('error', color !== 'white');
        banner.classList.remove('hidden');
        clearTimeout(this.statusTimeout);
        this.statusTimeout = setTimeout(() => banner.classList.add('hidden'), 4800);
    }

    _onResize() {
        if (!this.renderer || this.hubMode === 4) return;
        const w = this.studioWidth = Math.max(1, this.renderDiv.clientWidth);
        const h = this.studioHeight = Math.max(1, this.renderDiv.clientHeight);
        this.camera.aspect = w / h;
        this.camera.position.z = 700 * Math.max(1, .7 / this.camera.aspect);
        this.camera.updateProjectionMatrix();
        const maxPixels = this.touchControls ? 800_000 : this.gameState === 'tracking' ? 1_300_000 : Infinity;
        const ratio = Math.min(window.devicePixelRatio || 1, this.touchControls ? 1 : 1.25, Math.sqrt(maxPixels / (w * h)));
        if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
        this.renderer.setSize(w, h);
        this.pipeline?.resize(Math.floor(w * Math.min(1, ratio)), Math.floor(h * Math.min(1, ratio)));
        this.videoElement.style.width = w + 'px';
        this.videoElement.style.height = h + 'px';
    }

    _scheduleFrame() {
        if (this.frameId || document.hidden || this.hubMode === 4 || !this.renderer) return;
        this.frameId = requestAnimationFrame(() => {
            this.frameId = 0;
            this._animate();
        });
    }

    _animate() {
        if (document.hidden || this.hubMode === 4) return;
        this._scheduleFrame();
        const dt = Math.min(0.05, this.clock.getDelta());
        const elapsed = this.clock.elapsedTime;

        if (this.pandaModel && this.hubMode === 1) {
            if (this.pandaModel.userData.isProceduralAI) {
                updateRigAnimation(this.pandaModel, elapsed, this.isExploded || this.targetExplode > 0.15);
            } else if (this.animationMixer) {
                this.animationMixer.update(dt);
            }

            updateGPULayers(this.pandaModel, elapsed, this.currentExplode);

            // Smooth angular inertia decay so spinning feels silky-smooth instead of stiff
            if (this.rotateHandIndex === -1 && (Math.abs(this.rotVelY) > 0.0002 || Math.abs(this.rotVelX) > 0.0002)) {
                this.pandaModel.rotation.y += this.rotVelY;
                this.pandaModel.rotation.x += this.rotVelX;
                const damp = Math.pow(0.91, dt * 60);
                this.rotVelY *= damp;
                this.rotVelX *= damp;
            }

            if (Math.abs(this.currentExplode - this.targetExplode) > 0.005) {
                this.currentExplode += (this.targetExplode - this.currentExplode) * Math.min(1, dt * 8);
                applyExplode(this.pandaModel, this.currentExplode, dt);
            } else if (this.currentExplode !== this.targetExplode) {
                this.currentExplode = this.targetExplode;
                applyExplode(this.pandaModel, this.currentExplode, dt);
            }

            this.dissolver.update(dt, this.pandaModel);
        }

        if (this.hubMode !== 3) {
            updateHologramPedestal(this.hologramPedestal, dt, elapsed);
        }

        if (this.jarvisUniverse && this.hubMode === 3) {
            this.jarvisUniverse.update(
                dt,
                elapsed,
                this.hands,
                this.studioWidth,
                this.studioHeight
            );
        }

        if (this.pipeline) {
            this.pipeline.render(elapsed);
        } else {
            this.renderer.render(this.scene, this.camera);
        }
        if (this.handTracking) void this._sampleHands();
    }


}
