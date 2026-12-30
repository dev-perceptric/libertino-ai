// Shrinks a picture, video or sound for a guide page and gives a video its poster.
// Run: node scripts/guide-media.mjs <file> <page> <name> [second for the poster]
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [file, page, name, posterAt = '0'] = process.argv.slice(2);
if (!name) throw new Error('Give a file, the page it is for and a name');
const folder = fileURLToPath(new URL(`../public/guides/${page}/`, import.meta.url));
mkdirSync(folder, { recursive: true });
const ffmpeg = (...args) => {
  const { status, stderr } = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  if (status !== 0) throw new Error(stderr);
};
const picture = (from, to, ...seek) => ffmpeg(...seek, '-i', from, '-frames:v', '1', '-vf', "scale='min(1600,iw)':-2", '-c:v', 'libwebp', '-quality', '80', '-pix_fmt', 'yuv420p', '-map_metadata', '-1', to);

const kind = /\.(mp4|mov|webm)$/i.test(file) ? 'mp4' : /\.(mp3|wav|m4a)$/i.test(file) ? 'mp3' : 'webp';
const out = `${folder}${name}.${kind}`;
if (kind === 'webp') picture(file, out);
if (kind === 'mp3') ffmpeg('-i', file, '-b:a', '128k', '-map_metadata', '-1', out);
if (kind === 'mp4') {
  ffmpeg('-i', file, '-c:v', 'libx264', '-crf', '25', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-map_metadata', '-1', out);
  picture(file, `${folder}${name}-poster.webp`, '-ss', posterAt);
}
console.log(`${out}: ${Math.round(statSync(out).size / 1024)} KB`);
