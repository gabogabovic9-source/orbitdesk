export interface CaptionWord { word: string; start: number; end: number }
export interface ShortProps {
  [key: string]: unknown;
  audio: string | null; // path relative to the public dir
  images: string[]; // paths relative to the public dir
  words: CaptionWord[];
  durationInSeconds: number;
  hook: string;
  visualStyle: string; // nasa_photo_kenburns | kinetic_text | orbit_3d
  needs3d: boolean;
  pacing: string;
  credit: string;
}
