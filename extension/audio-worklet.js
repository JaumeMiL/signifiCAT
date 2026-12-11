class PontPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(2048);
    this.offset = 0;
  }
  process(inputs) {
    const bus = inputs[0];
    if (!bus?.length) return true;
    for (let i = 0; i < bus[0].length; i++) {
      let sample = 0;
      for (const channel of bus) sample += channel[i];
      this.buffer[this.offset++] = sample / bus.length;
      if (this.offset === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(2048);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('pont-pcm', PontPcm);
