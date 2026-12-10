import { Euler, MathUtils, Quaternion, Vector3 } from 'three';

const screenNormal = new Vector3(0, 0, 1);

export class MotionLook {
  constructor() {
    this.state = 'off';
    this.enabled = false;
    this.onChange = null;
    this.rotation = new Quaternion();
    this.devicePose = new Quaternion();
    this.pose = new Quaternion();
    this.reference = new Quaternion();
    this.screenRotation = new Quaternion();
    this.euler = new Euler(0, 0, 0, 'ZXY');
    this.attempt = 0;
    this.suspended = false;
    this.permitted = false;
    this.hasHeading = null;
    this.handleReading = event => this.read(event);
    this.handleVisibility = () => this.syncListening();
    this.handleScreenChange = () => {
      if (this.state === 'active') this.rotation.multiplyQuaternions(this.reference, this.updateScreenPose()).normalize();
    };
  }

  get supported() {
    return window.isSecureContext && typeof window.DeviceOrientationEvent === 'function';
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.onChange?.(state);
  }

  async start() {
    if (this.enabled) return;
    if (!this.supported) {
      this.setState('unavailable');
      return;
    }
    const attempt = ++this.attempt;
    this.enabled = true;
    const sensor = window.DeviceOrientationEvent;
    if (typeof sensor.requestPermission === 'function') {
      this.setState('requesting');
      try {
        // Safari requires this call to happen in the original user gesture.
        const permission = sensor.requestPermission();
        const cancelled = new Promise(resolve => { this.cancelRequest = resolve; });
        this.timer = window.setTimeout(() => this.finish('unavailable'), 30000);
        const result = await Promise.race([permission, cancelled]);
        if (attempt !== this.attempt) return;
        window.clearTimeout(this.timer);
        this.cancelRequest = null;
        if (result !== 'granted') {
          this.finish('denied');
          return;
        }
      } catch (error) {
        if (attempt === this.attempt) {
          this.finish(['NotAllowedError', 'SecurityError'].includes(error?.name) ? 'denied' : 'unavailable');
        }
        return;
      }
    }
    this.permitted = true;
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.syncListening();
  }

  stop() { this.finish('off'); }

  finish(state) {
    this.attempt++;
    this.enabled = this.permitted = false;
    this.cancelRequest?.();
    this.cancelRequest = null;
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.detachReadings();
    this.setState(state);
  }

  detachReadings() {
    window.clearTimeout(this.timer);
    window.removeEventListener('deviceorientation', this.handleReading);
    window.screen.orientation?.removeEventListener?.('change', this.handleScreenChange);
    window.removeEventListener('orientationchange', this.handleScreenChange);
    this.hasHeading = null;
    this.rotation.identity();
  }

  setSuspended(suspended) {
    if (this.suspended === suspended) return;
    this.suspended = suspended;
    this.syncListening();
  }

  syncListening() {
    if (!this.permitted) return;
    if (this.suspended || document.hidden) {
      this.detachReadings();
      this.setState('paused');
    } else if (this.state !== 'active' && this.state !== 'waiting') {
      this.detachReadings();
      window.addEventListener('deviceorientation', this.handleReading);
      window.screen.orientation?.addEventListener?.('change', this.handleScreenChange);
      window.addEventListener('orientationchange', this.handleScreenChange);
      this.timer = window.setTimeout(() => this.finish('unavailable'), 6000);
      this.setState('waiting');
    }
  }

  recenter() {
    this.rotation.identity();
    if (this.state === 'active') this.reference.copy(this.updateScreenPose()).invert();
  }

  updateScreenPose() {
    const angle = window.screen.orientation?.angle ?? window.orientation ?? 0;
    this.screenRotation.setFromAxisAngle(screenNormal, -MathUtils.degToRad(angle));
    return this.pose.copy(this.devicePose).multiply(this.screenRotation);
  }

  read({ alpha, beta, gamma }) {
    if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    const hasHeading = Number.isFinite(alpha);
    const rad = MathUtils.degToRad;
    // Device coordinates use intrinsic Z-X-Y rotations. Rotate about the screen
    // normal to express the camera axes in the current display orientation.
    this.euler.set(rad(beta), rad(gamma), hasHeading ? rad(alpha) : 0, 'ZXY');
    this.devicePose.setFromEuler(this.euler);
    this.updateScreenPose();
    if (this.hasHeading !== hasHeading) {
      // An arriving compass heading can change the sensor frame. In contrast,
      // keep the same reference as the screen turns so the physical roll and
      // display rotation cancel when the phone settles in landscape.
      this.reference.copy(this.pose).invert().premultiply(this.rotation);
      this.hasHeading = hasHeading;
    }
    this.rotation.multiplyQuaternions(this.reference, this.pose).normalize();
    if (this.state !== 'active') {
      window.clearTimeout(this.timer);
      this.setState('active');
    }
  }
}
