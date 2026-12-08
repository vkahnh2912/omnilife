export class SpeechManager {
    constructor(onTranscript, onRecognitionActive, onCommandRecognized, onCreativeSpeech) {
        this.onTranscript = onTranscript;
        this.onRecognitionActive = onRecognitionActive;
        this.onCommandRecognized = onCommandRecognized;
        this.onCreativeSpeech = onCreativeSpeech;
        this.recognition = null;
        this.isRecognizing = false;
        this.finalTranscript = '';
        this.interimTranscript = '';
        this.shouldRestart = false;
        this.ttsEnabled = false;
        this.viVoice = null;
        this._initVietnameseVoice();

        var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SpeechRecognition) {
            this.recognition = new SpeechRecognition();
            this.recognition.lang = 'vi-VN';
            this.recognition.continuous = true;
            this.recognition.interimResults = true;

            this.recognition.onstart = () => {
                this.isRecognizing = true;
                if (this.onRecognitionActive) this.onRecognitionActive(true);
            };

            this.recognition.onresult = (event) => {
                this.interimTranscript = '';
                for (let i = event.resultIndex; i < event.results.length; ++i) {
                    const textRaw = event.results[i][0].transcript;
                    if (event.results[i].isFinal) {
                        const clean = textRaw.trim().toLowerCase().replace(/[.,!?]+$/g, '');
                        if (this.onTranscript) {
                            this.onTranscript(textRaw, '');
                        }
                        this._processUtterance(clean, textRaw.trim());
                        this.finalTranscript = '';
                    } else {
                        this.interimTranscript += textRaw;
                        if (this.onTranscript) {
                            this.onTranscript(null, this.interimTranscript);
                        }
                    }
                }
                if (this.interimTranscript && !event.results[event.results.length - 1].isFinal) {
                    if (this.onTranscript) {
                        this.onTranscript(null, this.interimTranscript);
                    }
                }
            };

            this.recognition.onerror = (event) => {
                const wasRecognizing = this.isRecognizing;
                this.isRecognizing = false;
                this.finalTranscript = '';
                this.interimTranscript = '';
                if (this.onTranscript) this.onTranscript('', '');
                if (wasRecognizing && this.onRecognitionActive) this.onRecognitionActive(false);
                if (!['aborted', 'no-speech'].includes(event.error)) {
                    this.shouldRestart = false;
                    const message = event.error === 'not-allowed' || event.error === 'service-not-allowed'
                        ? 'Micro chưa được cấp quyền.'
                        : 'Chưa nhận dạng được giọng nói. Kiểm tra micro hoặc kết nối mạng.';
                    this.onError?.(message);
                }
            };

            this.recognition.onend = () => {
                const wasRecognizing = this.isRecognizing;
                this.isRecognizing = false;
                this.finalTranscript = '';
                this.interimTranscript = '';
                if (this.onTranscript) this.onTranscript('', '');
                if (wasRecognizing && this.onRecognitionActive) this.onRecognitionActive(false);
                if (this.recognition.continuous && this.shouldRestart) {
                    setTimeout(() => this.startRecognition(), 250);
                }
            };
        } else {
            console.warn('Web Speech API is not supported in this browser.');
        }
    }

    _initVietnameseVoice() {
        if (!('speechSynthesis' in window)) return;
        const pickVoice = () => {
            const voices = window.speechSynthesis.getVoices() || [];
            // Prioritize natural Vietnamese voices (e.g. Microsoft HoaiMy/NamMinh or Google tiếng Việt)
            this.viVoice = voices.find((v) => {
                const lang = (v.lang || '').toLowerCase();
                const name = (v.name || '').toLowerCase();
                return lang.startsWith('vi') || name.includes('vietnam') || name.includes('tiếng việt');
            }) || null;
        };
        pickVoice();
        if (typeof window.speechSynthesis.addEventListener === 'function') {
            window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
        }
    }

    hasVietnameseVoice() {
        if (!this.viVoice) {
            const voices = ('speechSynthesis' in window) ? (window.speechSynthesis.getVoices() || []) : [];
            this.viVoice = voices.find((v) => {
                const lang = (v.lang || '').toLowerCase();
                const name = (v.name || '').toLowerCase();
                return lang.startsWith('vi') || name.includes('vietnam') || name.includes('tiếng việt');
            }) || null;
        }
        return Boolean(this.viVoice);
    }

    _processUtterance(clean, rawText) {
        const commandList = [
            ['chế độ 4', 'hub:4'],
            ['chế độ bốn', 'hub:4'],
            ['mở góc học', 'hub:4'],
            ['góc học', 'hub:4'],
            ['chế độ 1', 'hub:1'],
            ['chế độ một', 'hub:1'],
            ['sân chơi', 'hub:1'],
            ['chế độ 3', 'hub:3'],
            ['chế độ ba', 'hub:3'],
            ['vũ trụ hạt', 'hub:3'],
            ['jarvis', 'hub:3'],

            ['lò phản ứng', 'jarvis:reactor'],
            ['arc reactor', 'jarvis:reactor'],
            ['hố đen', 'jarvis:vortex'],
            ['lốc xoáy', 'jarvis:vortex'],
            ['mobius', 'jarvis:mobius'],
            ['vô cực', 'jarvis:mobius'],
            ['đuổi tay', 'jarvis:holopalm'],
            ['holopalm', 'jarvis:holopalm'],
            ['cây thông', 'jarvis:noel'],
            ['noel', 'jarvis:noel'],
            ['ngân hà', 'jarvis:galaxy'],
            ['thiên hà', 'jarvis:galaxy'],
            ['sao thổ', 'jarvis:saturn'],
            ['hành tinh', 'jarvis:saturn'],
            ['xoắn kép', 'jarvis:dna'],
            ['adn', 'jarvis:dna'],
            ['dna', 'jarvis:dna'],
            ['trái tim', 'jarvis:heart'],
            ['hoa sen', 'jarvis:lotus'],
            ['phượng hoàng', 'jarvis:phoenix'],
            ['đôi cánh', 'jarvis:phoenix'],
            ['thiên thần', 'jarvis:phoenix'],

            ['chất liệu thực', 'shader:pbr'],
            ['hạt lượng tử', 'shader:points'],
            ['hạt 3d', 'shader:points'],
            ['hologram', 'shader:hologram'],
            ['x-ray', 'shader:xray'],
            ['dây đồng', 'shader:xray'],
            ['vàng titan', 'shader:gold'],

            ['tự động', 'auto'],
            ['phân tách', 'explode'],
            ['tách ra', 'explode'],
            ['bung ra', 'explode'],
            ['lắp lại', 'assemble'],
            ['gộp lại', 'assemble'],
            ['hợp lại', 'assemble'],
            ['giải thể', 'dissolve'],
            ['tan biến', 'dissolve'],
            ['tan rã', 'dissolve'],
            ['tái tạo', 'reform'],
            ['hồi sinh', 'reform'],
            ['tạo lại', 'reform'],
            ['đặt lại', 'reset'],
            ['về giữa', 'reset'],

            ['di chuyển', 'drag'],
            ['kéo', 'drag'],
            ['nắm', 'drag'],
            ['xoay', 'rotate'],
            ['quay', 'rotate'],
            ['thu phóng', 'scale'],
            ['phóng to', 'scale'],
            ['thu nhỏ', 'scale'],
            ['kích thước', 'scale'],
            ['động tác', 'animate'],
            ['hoạt ảnh', 'animate'],
        ];

        const creativePrefixes = ['tạo ', 'sinh ra ', 'thiết kế ', 'triệu hồi ', 'hãy tạo ', 'làm một ', 'tạo một '];
        const isCreativePhrase = creativePrefixes.some((p) => clean.includes(p)) && clean.length >= 8;

        if (isCreativePhrase && this.onCreativeSpeech) {
            this.onCreativeSpeech(rawText);
            return;
        }

        for (const [phrase, cmd] of commandList) {
            if (clean.includes(phrase)) {
                if (this.onCommandRecognized) {
                    this.onCommandRecognized(cmd);
                }
                return;
            }
        }
    }

    speak(text) {
        if (!this.ttsEnabled || !('speechSynthesis' in window) || !text) return;
        // CRITICAL: Never let an English fallback voice mangle Vietnamese text
        if (!this.hasVietnameseVoice()) {
            return;
        }
        try {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(text);
            utter.voice = this.viVoice;
            utter.lang = this.viVoice.lang || 'vi-VN';
            utter.rate = 1.04;
            utter.pitch = 1.0;
            window.speechSynthesis.speak(utter);
        } catch (err) {
            console.warn('TTS skipped:', err);
        }
    }

    startRecognition() {
        if (!this.recognition || this.isRecognizing || !this.shouldRestart) return;
        try {
            this.finalTranscript = '';
            this.interimTranscript = '';
            this.recognition.start();
        } catch (error) {
            if (error.name === 'InvalidStateError') return;
            this.shouldRestart = false;
            this.onError?.('Không mở được micro.');
        }
    }

    stopRecognition() {
        this.shouldRestart = false;
        if (this.recognition) this.recognition.abort();
    }

    requestPermissionAndStart() {
        if (!this.recognition || this.shouldRestart) return;
        this.shouldRestart = true;
        this.startRecognition();
    }
}
