// Procedural WebAudio Synthesizer for Foldpark
// Synthesizes speed-dependent wind rush, rail rumble, and chain-lift clicks with zero external audio assets.

export class CoasterAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.windGain = null;
    this.windFilter = null;
    this.rumbleGain = null;
    this.rumbleOsc = null;
    this.lastTieIndex = -1;
  }

  toggle() {
    if (!this.enabled) {
      this.enable();
    } else {
      this.disable();
    }
    return this.enabled;
  }

  enable() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      this.ctx = new AudioCtx();

      // White noise buffer (2 seconds looped) for aerodynamic wind rush
      const bufferSize = this.ctx.sampleRate * 2;
      const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = noiseBuffer;
      noiseSrc.loop = true;

      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 320;
      this.windFilter.Q.value = 0.85;

      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.0;

      noiseSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.ctx.destination);
      noiseSrc.start();

      // Low steel rail rolling rumble
      this.rumbleOsc = this.ctx.createOscillator();
      this.rumbleOsc.type = 'sawtooth';
      this.rumbleOsc.frequency.value = 48;

      const rumbleFilter = this.ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.value = 110;

      this.rumbleGain = this.ctx.createGain();
      this.rumbleGain.gain.value = 0.0;

      this.rumbleOsc.connect(rumbleFilter);
      rumbleFilter.connect(this.rumbleGain);
      this.rumbleGain.connect(this.ctx.destination);
      this.rumbleOsc.start();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    this.enabled = true;
    return true;
  }

  disable() {
    this.enabled = false;
    if (this.windGain && this.ctx) {
      this.windGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      this.rumbleGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  update(speedMetersPerSec, arcMeters, isOnLift, isPlaying) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;

    if (!isPlaying) {
      this.windGain.gain.setTargetAtTime(0, now, 0.06);
      this.rumbleGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const normSpeed = Math.min(2.2, Math.max(0, speedMetersPerSec / 22.0));
    this.windFilter.frequency.setTargetAtTime(200 + speedMetersPerSec * 24, now, 0.08);
    this.windGain.gain.setTargetAtTime(Math.min(0.22, 0.025 + Math.pow(normSpeed, 1.65) * 0.11), now, 0.08);

    this.rumbleOsc.frequency.setTargetAtTime(36 + speedMetersPerSec * 1.6, now, 0.08);
    this.rumbleGain.gain.setTargetAtTime(Math.min(0.06, 0.008 + normSpeed * 0.024), now, 0.08);

    // Trigger subtle rhythmic cross-tie click or chain-lift clack every ~1.05m
    const tieSpacing = isOnLift ? 0.72 : 1.35;
    const tieIdx = Math.floor(arcMeters / tieSpacing);
    if (tieIdx !== this.lastTieIndex) {
      this.lastTieIndex = tieIdx;
      this._triggerClick(isOnLift, normSpeed);
    }
  }

  _triggerClick(isLift, normSpeed) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = isLift ? 'square' : 'triangle';
    osc.frequency.setValueAtTime(isLift ? 720 : 145 + normSpeed * 50, now);
    osc.frequency.exponentialRampToValueAtTime(isLift ? 280 : 65, now + 0.035);

    const vol = isLift ? 0.042 : Math.min(0.035, 0.01 + normSpeed * 0.015);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }
}
