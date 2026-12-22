/**
 * Plays ITACHI's original synthesized WAV sound cues from assets/sounds/v2/.
 */
(function () {
  const MAP = {
    startup: '../../assets/sounds/v2/startup.wav',
    wake: '../../assets/sounds/v2/wake.wav',
    listen: '../../assets/sounds/v2/listen.wav',
    reveal: '../../assets/sounds/v2/reveal.wav',
    panel: '../../assets/sounds/v2/panel.wav',
    done: '../../assets/sounds/v2/done.wav',
    warning: '../../assets/sounds/v2/warning.wav',
    dismiss: '../../assets/sounds/v2/dismiss.wav',
    tick: '../../assets/sounds/v2/tick.wav',
    activate: '../../assets/sounds/v2/activate.wav',
  };

  const cache = new Map();
  let enabled = true;

  function play(name, volume = 0.35) {
    if (!enabled) return;
    const src = MAP[name];
    if (!src) return;
    try {
      let audio = cache.get(name);
      if (!audio) {
        audio = new Audio(src);
        cache.set(name, audio);
      }
      audio.currentTime = 0;
      audio.volume = volume;
      audio.play().catch(() => {});
    } catch {
      // Ignore autoplay errors
    }
  }

  function setEnabled(val) {
    enabled = Boolean(val);
  }

  window.ItachiSounds = { play, setEnabled };
})();
