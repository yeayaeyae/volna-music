/**
 * Детерминированный синтезатор коротких «песен» для демо-каталога (без внешних кодеков и сэмплов).
 * Одна и та же спецификация всегда даёт один и тот же звук; разные тональности, лады, темп, тембры
 * и ритм-секции делают треки различимыми на слух.
 */

export const SAMPLE_RATE = 44_100;

export type WaveName = 'sine' | 'triangle' | 'saw' | 'square';
export type ScaleName = 'major' | 'minor' | 'pentatonic' | 'dorian' | 'mixolydian' | 'phrygian';
export type DrumPattern =
  'none' | 'soft' | 'four' | 'rock' | 'hiphop' | 'reggae' | 'latin' | 'metal';

export interface SynthSpec {
  seed: number;
  durationSec: number;
  bpm: number;
  /** MIDI-номер тоники (60 = до первой октавы) */
  rootMidi: number;
  scale: ScaleName;
  lead: WaveName;
  bass: WaveName;
  drums: DrumPattern;
  /** вероятность ноты мелодии на каждой восьмой, 0..1 */
  density: number;
  /** сдвиг мелодии в октавах относительно тоники */
  leadOctave: number;
  /** громкость аккордового фона, 0..1 */
  pad: number;
}

const SCALES: Record<ScaleName, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonic: [0, 2, 4, 7, 9],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
};

/** Гармоники (номер, амплитуда): аддитивный синтез без алиасинга. */
const HARMONICS: Record<WaveName, Array<[number, number]>> = {
  sine: [[1, 1]],
  triangle: [
    [1, 1],
    [3, -1 / 9],
    [5, 1 / 25],
  ],
  saw: [
    [1, 1],
    [2, 1 / 2],
    [3, 1 / 3],
    [4, 1 / 4],
  ],
  square: [
    [1, 1],
    [3, 1 / 3],
    [5, 1 / 5],
  ],
};

/** Прогрессии аккордов: степени лада (0 = I). */
const PROGRESSIONS: number[][] = [
  [0, 4, 5, 3],
  [0, 5, 3, 4],
  [5, 3, 0, 4],
  [0, 3, 4, 3],
  [0, 2, 3, 4],
];

/** Малый детерминированный ГПСЧ (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Числовое зерно из строки (FNV-1a). */
export function seedFromString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const midiToHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const mod = (n: number, m: number) => ((n % m) + m) % m;

function addTone(
  buf: Float32Array,
  startSec: number,
  durSec: number,
  freq: number,
  amp: number,
  wave: WaveName,
  attackSec: number,
  releaseSec: number,
): void {
  const harmonics = HARMONICS[wave];
  const start = Math.floor(startSec * SAMPLE_RATE);
  const length = Math.floor((durSec + releaseSec) * SAMPLE_RATE);
  const attack = Math.max(1, Math.floor(attackSec * SAMPLE_RATE));
  const sustain = Math.floor(durSec * SAMPLE_RATE);
  const release = Math.max(1, length - sustain);
  const step = (2 * Math.PI * freq) / SAMPLE_RATE;
  for (let i = 0; i < length; i++) {
    const index = start + i;
    if (index >= buf.length) break;
    let env: number;
    if (i < attack) env = i / attack;
    else if (i < sustain) env = 1 - 0.35 * ((i - attack) / Math.max(1, sustain - attack));
    else env = 0.65 * (1 - (i - sustain) / release);
    let value = 0;
    const phase = step * i;
    for (const [n, a] of harmonics) value += a * Math.sin(phase * n);
    buf[index] = (buf[index] ?? 0) + value * env * amp;
  }
}

function addKick(buf: Float32Array, startSec: number, amp: number): void {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const length = Math.floor(0.18 * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const index = start + i;
    if (index >= buf.length) break;
    const t = i / SAMPLE_RATE;
    const freq = 45 + 90 * Math.exp(-t * 28);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    buf[index] = (buf[index] ?? 0) + Math.sin(phase) * Math.exp(-t * 18) * amp;
  }
}

function addNoise(
  buf: Float32Array,
  rnd: () => number,
  startSec: number,
  durSec: number,
  amp: number,
): void {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const length = Math.floor(durSec * SAMPLE_RATE);
  let previous = 0;
  for (let i = 0; i < length; i++) {
    const index = start + i;
    if (index >= buf.length) break;
    const sample = rnd() * 2 - 1;
    // разность соседних отсчётов = грубый ФВЧ: «шипение» хет/снейра
    const high = sample - previous;
    previous = sample;
    buf[index] = (buf[index] ?? 0) + high * 0.5 * Math.exp((-i / length) * 6) * amp;
  }
}

/** Ритм-секция: на каждую восьмую в такте (0..7) выбираются удары. */
function drumHits(
  pattern: DrumPattern,
  eighth: number,
): { kick: boolean; snare: boolean; hat: boolean } {
  switch (pattern) {
    case 'none':
      return { kick: false, snare: false, hat: false };
    case 'soft':
      return { kick: eighth === 0, snare: false, hat: eighth % 2 === 1 };
    case 'four':
      return { kick: eighth % 2 === 0, snare: eighth === 2 || eighth === 6, hat: eighth % 2 === 1 };
    case 'rock':
      return {
        kick: eighth === 0 || eighth === 3 || eighth === 4,
        snare: eighth === 2 || eighth === 6,
        hat: true,
      };
    case 'hiphop':
      return {
        kick: eighth === 0 || eighth === 5,
        snare: eighth === 2 || eighth === 6,
        hat: eighth % 2 === 1,
      };
    case 'reggae':
      return { kick: eighth === 4, snare: eighth === 4, hat: eighth % 2 === 1 };
    case 'latin':
      return {
        kick: eighth === 0 || eighth === 3 || eighth === 6,
        snare: eighth === 2 || eighth === 5,
        hat: true,
      };
    case 'metal':
      return { kick: true, snare: eighth === 2 || eighth === 6, hat: eighth % 2 === 0 };
  }
}

/** Рендерит спецификацию в моно PCM Int16 (SAMPLE_RATE Гц). */
export function synthTrack(spec: SynthSpec): Int16Array {
  const total = Math.round(spec.durationSec * SAMPLE_RATE);
  const buf = new Float32Array(total);
  const rnd = mulberry32(spec.seed);
  const scale = SCALES[spec.scale];
  const beat = 60 / spec.bpm;
  const eighth = beat / 2;
  const barLen = beat * 4;
  const bars = Math.ceil(spec.durationSec / barLen);
  const progression = PROGRESSIONS[Math.floor(rnd() * PROGRESSIONS.length)] ?? [0, 4, 5, 3];

  const degreeToMidi = (degree: number, octave: number) =>
    spec.rootMidi +
    12 * (octave + Math.floor(degree / scale.length)) +
    (scale[mod(degree, scale.length)] ?? 0);

  let melodyDegree = Math.floor(rnd() * scale.length);

  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * barLen;
    const chordRoot = progression[bar % progression.length] ?? 0;

    // аккордовый фон: тоника, терция и квинта аккорда по ладу
    for (const offset of [0, 2, 4]) {
      addTone(
        buf,
        barStart,
        barLen * 0.95,
        midiToHz(degreeToMidi(chordRoot + offset, 0)),
        0.1 * spec.pad,
        'sine',
        0.12,
        0.25,
      );
    }

    // бас: корень аккорда на сильные доли (+ октава в середине такта у динамичных стилей)
    const bassMidi = degreeToMidi(chordRoot, -1);
    addTone(buf, barStart, beat * 1.8, midiToHz(bassMidi), 0.22, spec.bass, 0.01, 0.1);
    addTone(
      buf,
      barStart + beat * 2,
      beat * 1.4,
      midiToHz(bassMidi + (rnd() < 0.5 ? 0 : 7)),
      0.2,
      spec.bass,
      0.01,
      0.1,
    );

    // мелодия и ударные по восьмым
    for (let step = 0; step < 8; step++) {
      const time = barStart + step * eighth;
      if (time >= spec.durationSec) break;

      const hits = drumHits(spec.drums, step);
      if (hits.kick) addKick(buf, time, 0.5);
      if (hits.snare) addNoise(buf, rnd, time, 0.14, 0.32);
      if (hits.hat) addNoise(buf, rnd, time, 0.04, 0.12);

      if (rnd() < spec.density) {
        // случайное блуждание по ладу; на сильных долях тянемся к звукам аккорда
        const move = Math.floor(rnd() * 5) - 2;
        melodyDegree += move;
        if (step % 4 === 0) melodyDegree = chordRoot + [0, 2, 4][Math.floor(rnd() * 3)]!;
        melodyDegree = Math.max(-3, Math.min(scale.length + 3, melodyDegree));
        const length = (rnd() < 0.35 ? 2 : 1) * eighth;
        addTone(
          buf,
          time,
          length * 0.9,
          midiToHz(degreeToMidi(melodyDegree, spec.leadOctave)),
          0.17,
          spec.lead,
          0.008,
          0.12,
        );
      }
    }
  }

  // плавное начало и затухание, нормализация по пику
  const fadeIn = Math.floor(0.05 * SAMPLE_RATE);
  const fadeOut = Math.floor(1.5 * SAMPLE_RATE);
  let peak = 0;
  for (let i = 0; i < total; i++) {
    let gain = 1;
    if (i < fadeIn) gain = i / fadeIn;
    if (i > total - fadeOut) gain = Math.min(gain, (total - i) / fadeOut);
    const value = (buf[i] ?? 0) * gain;
    buf[i] = value;
    peak = Math.max(peak, Math.abs(value));
  }
  const scaleTo = peak > 0 ? 0.85 / peak : 1;
  const pcm = new Int16Array(total);
  for (let i = 0; i < total; i++) {
    pcm[i] = Math.max(-32768, Math.min(32767, Math.round((buf[i] ?? 0) * scaleTo * 32767)));
  }
  return pcm;
}
