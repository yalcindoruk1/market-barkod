// Sesler. iPhone sesi ancak bir dokunuştan sonra açar; ilk dokunuşta hazırlanır.
const KEY = 'barkod-ses';
let audio;
export const soundOn = () => localStorage.getItem(KEY) !== '0';
export const setSound = (on) => localStorage.setItem(KEY, on ? '1' : '0');
export function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  audio ??= new Ctx();
  if (audio.state !== 'running') audio.resume().catch(() => {});
}
document.addEventListener('click', unlockAudio, true);

function tone(freq, volume, seconds) {
  if (!soundOn() || audio?.state !== 'running') return;
  const osc = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(now + seconds + 0.01);
}
export function beep(freq) {
  navigator.vibrate?.(60);
  tone(freq, 0.25, 0.15);
}
// Yeni kayıt sesi: küçük bir zil gibi, üst üste iki titreşim.
export function ting() {
  tone(1760, 0.22, 0.7);
  tone(4400, 0.07, 0.35);
}
