// Web Audio API Sound Manager
function _class_call_check(instance, Constructor) {
    if (!(instance instanceof Constructor)) {
        throw new TypeError("Cannot call a class as a function");
    }
}
function _defineProperties(target, props) {
    for(var i = 0; i < props.length; i++){
        var descriptor = props[i];
        descriptor.enumerable = descriptor.enumerable || false;
        descriptor.configurable = true;
        if ("value" in descriptor) descriptor.writable = true;
        Object.defineProperty(target, descriptor.key, descriptor);
    }
}
function _create_class(Constructor, protoProps, staticProps) {
    if (protoProps) _defineProperties(Constructor.prototype, protoProps);
    if (staticProps) _defineProperties(Constructor, staticProps);
    return Constructor;
}
export var AudioManager = /*#__PURE__*/ function() {
    "use strict";
    function AudioManager() {
        _class_call_check(this, AudioManager);
        var AudioContext = window.AudioContext || window.webkitAudioContext;
        this.audioCtx = null;
        this.isInitialized = false;
        this.lastClickTime = 0;
        this.clickInterval = 200;
        if (AudioContext) {
            try {
                this.audioCtx = new AudioContext();
                this.isInitialized = true;
            } catch (e) {
                console.error("Error creating AudioContext:", e);
            }
        } else {
            console.warn("Web Audio API is not supported in this browser.");
        }
    }
    _create_class(AudioManager, [
        {
            key: "resumeContext",
            value: function resumeContext() {
                if (this.audioCtx && this.audioCtx.state === 'suspended') {
                    this.audioCtx.resume().catch(function(e) {
                        return console.error("Error resuming AudioContext:", e);
                    });
                }
            }
        },
        {
            key: "playInteractionClickSound",
            value: function playInteractionClickSound() {
                if (!this.isInitialized || !this.audioCtx || this.audioCtx.state !== 'running') return;
                var internalCurrentTime = this.audioCtx.currentTime;
                if (internalCurrentTime - this.lastClickTime < this.clickInterval / 1000) return;
                this.lastClickTime = internalCurrentTime;
                var oscillator = this.audioCtx.createOscillator();
                var gainNode = this.audioCtx.createGain();
                oscillator.connect(gainNode);
                gainNode.connect(this.audioCtx.destination);
                oscillator.type = 'sine';
                oscillator.frequency.setValueAtTime(1200, internalCurrentTime);
                oscillator.frequency.exponentialRampToValueAtTime(600, internalCurrentTime + 0.01);
                gainNode.gain.setValueAtTime(0, internalCurrentTime);
                gainNode.gain.linearRampToValueAtTime(0.08, internalCurrentTime + 0.003);
                gainNode.gain.exponentialRampToValueAtTime(0.0001, internalCurrentTime + 0.005);
                oscillator.start(internalCurrentTime);
                oscillator.stop(internalCurrentTime + 0.005);
            }
        },
        {
            key: "playMagicChime",
            value: function playMagicChime() {
                var _this = this;
                if (!this.isInitialized || !this.audioCtx) return;
                this.resumeContext();
                if (this.audioCtx.state !== 'running') return;
                var now = this.audioCtx.currentTime;
                [523.25, 659.25, 783.99, 1046.5].forEach(function(freq, idx) {
                    var osc = _this.audioCtx.createOscillator();
                    var gain = _this.audioCtx.createGain();
                    osc.type = 'triangle';
                    osc.frequency.setValueAtTime(freq, now + idx * 0.06);
                    gain.gain.setValueAtTime(0.0001, now + idx * 0.06);
                    gain.gain.linearRampToValueAtTime(0.07, now + idx * 0.06 + 0.02);
                    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.06 + 0.32);
                    osc.connect(gain);
                    gain.connect(_this.audioCtx.destination);
                    osc.start(now + idx * 0.06);
                    osc.stop(now + idx * 0.06 + 0.34);
                });
            }
        },
        {
            key: "playExplodeSound",
            value: function playExplodeSound(isReassemble) {
                if (!this.isInitialized || !this.audioCtx) return;
                this.resumeContext();
                if (this.audioCtx.state !== 'running') return;
                var now = this.audioCtx.currentTime;
                var osc = this.audioCtx.createOscillator();
                var gain = this.audioCtx.createGain();
                osc.type = 'sine';
                if (isReassemble) {
                    osc.frequency.setValueAtTime(220, now);
                    osc.frequency.exponentialRampToValueAtTime(720, now + 0.25);
                } else {
                    osc.frequency.setValueAtTime(720, now);
                    osc.frequency.exponentialRampToValueAtTime(180, now + 0.28);
                }
                gain.gain.setValueAtTime(0.0001, now);
                gain.gain.linearRampToValueAtTime(0.09, now + 0.03);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start(now);
                osc.stop(now + 0.32);
            }
        },
        {
            key: "playDissolveSound",
            value: function playDissolveSound() {
                if (!this.isInitialized || !this.audioCtx) return;
                this.resumeContext();
                if (this.audioCtx.state !== 'running') return;
                var now = this.audioCtx.currentTime;
                var osc = this.audioCtx.createOscillator();
                var gain = this.audioCtx.createGain();
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(480, now);
                osc.frequency.exponentialRampToValueAtTime(110, now + 0.45);
                gain.gain.setValueAtTime(0.0001, now);
                gain.gain.linearRampToValueAtTime(0.045, now + 0.05);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start(now);
                osc.stop(now + 0.5);
            }
        }
    ]);
    return AudioManager;
}();
