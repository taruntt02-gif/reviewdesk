#!/usr/bin/env node
// ReviewDesk · by Tarun. See LICENSE.
// Builds a ReviewDesk folder: prepares images and videos, writes desk.json and index.html.
//
//   node build_desk.mjs --out <desk dir> --title "<name>" [--credit "<name>"] [--group "<tab>"] <file>[=<label>] ...
//   node build_desk.mjs --out <desk dir> --append [--group "<tab>"] <file>[=<label>] ...      add files, keep the rest
//   node build_desk.mjs --out <desk dir> --append --live [--group "<tab>"] <file>[=<label>]  add a round live (no republish)
//   node build_desk.mjs --out <desk dir> --asset <file id>=<asset id>[,<poster asset id>]      record a live round's uploads
//   node build_desk.mjs --out <desk dir> --published <artifact url> [--slug <uuid>]             save where the desk lives
//   node build_desk.mjs --out <desk dir> --link <file id>                                       print the link that opens a file
//   node build_desk.mjs --out <desk dir> --credit "<name>"                                      change the credit line, then republish
//
// Needs ffmpeg and ffprobe (Homebrew's ffmpeg-full is used when installed).

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..');
const TEMPLATE = path.join(SKILL, 'assets', 'desk.html');
const LOGO = path.join(SKILL, 'assets', 'logo-symbol.svg');
const SETTINGS = path.join(SKILL, 'config.json');
const MAX_FILE = 30 * 1024 * 1024;       // publish and asset uploads take up to 32 MiB a file
const MAX_SIDE = 16000;
const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']);
const IMAGE_KEEP = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);

const args = process.argv.slice(2);
const opt = {files: []};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const val = () => { const v = args[++i]; if (v == null) die(`${a} needs a value`); return v; };
  if (a === '--out') opt.out = val();
  else if (a === '--title') opt.title = val();
  else if (a === '--credit') opt.credit = val();
  else if (a === '--group') opt.group = val();
  else if (a === '--key') opt.key = val();
  else if (a === '--append') opt.append = true;
  else if (a === '--live') opt.live = true;
  else if (a === '--asset') opt.asset = val();
  else if (a === '--published') opt.published = val();
  else if (a === '--slug') opt.slug = val();
  else if (a === '--link') opt.link = val();
  else if (a === '-h' || a === '--help') { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n')); process.exit(0); }
  else if (a.startsWith('--')) die(`unknown option ${a}`);
  else opt.files.push(a);
}
function die(msg) { console.error('build_desk: ' + msg); process.exit(1); }
if (!opt.out) die('--out <desk dir> is required');
const OUT = path.resolve(opt.out);
const STATE = path.join(OUT, 'desk.json');
const MEDIA = path.join(OUT, 'media');

const load = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : null);
const save = s => fs.writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n');
const settings = fs.existsSync(SETTINGS) ? JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) : {};

function tool(name) {
  const cands = [];
  try { const brew = execFileSync('brew', ['--prefix'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim(); cands.push(path.join(brew, 'opt', 'ffmpeg-full', 'bin', name)); } catch (e) {}
  cands.push('/opt/homebrew/opt/ffmpeg-full/bin/' + name, '/usr/local/opt/ffmpeg-full/bin/' + name);
  for (const c of cands) if (fs.existsSync(c)) return c;
  return name;
}
const FFMPEG = tool('ffmpeg'), FFPROBE = tool('ffprobe');
const run = (bin, a) => execFileSync(bin, a, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']});
function probe(file) {
  try { return JSON.parse(run(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file])); }
  catch (e) { die(`ffprobe could not read ${file}. Is ffmpeg installed? (${String(e.message).split('\n')[0]})`); }
}
const slugify = s => String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s.-]/g, '').replace(/[\s_.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'file';
const mb = n => (n / 1048576).toFixed(1) + ' MB';

function render(state) {
  let html = fs.readFileSync(TEMPLATE, 'utf8');
  if (fs.existsSync(LOGO)) {
    const inner = fs.readFileSync(LOGO, 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
    html = html.replace(/<!--LOGO-->[\s\S]*?<!--\/LOGO-->/, '<!--LOGO-->' + inner + '<!--/LOGO-->');
  }
  const cfg = {title: state.title, credit: state.credit, key: state.key, url: state.url || null,
    files: state.files.filter(f => !f.live || f.asset).map(f => ({id: f.id, label: f.label, group: f.group || null, kind: f.kind, w: f.w, h: f.h, fps: f.fps || null, dur: f.dur || null, added: f.added, beats: f.beats || undefined,
      src: f.asset ? null : f.src, poster: f.posterAsset ? null : (f.poster || null), asset: f.asset || null, posterAsset: f.posterAsset || null}))};
  const json = JSON.stringify(cfg).replace(/</g, '\\u003c');
  if (!html.includes('{"__CONFIG__":true}')) die('the template has no config slot');
  html = html.replace('{"__CONFIG__":true}', () => json);
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
}

function prepare(spec, state) {
  const eq = spec.lastIndexOf('=');
  const hasLabel = eq > 0 && !fs.existsSync(spec);
  const file = path.resolve(hasLabel ? spec.slice(0, eq) : spec);
  const label = hasLabel ? spec.slice(eq + 1) : path.basename(file, path.extname(file));
  if (!fs.existsSync(file)) die(`no such file: ${file}`);
  const ext = path.extname(file).toLowerCase();
  let id = slugify(label); const taken = new Set(state.files.map(f => f.id)); let k = 2; while (taken.has(id)) id = slugify(label) + '-' + k++;
  fs.mkdirSync(MEDIA, {recursive: true});
  const info = probe(file);
  const v = (info.streams || []).find(s => s.codec_type === 'video');
  if (!v) die(`${file} has no picture in it`);
  const entry = {id, label, group: opt.group || null, added: new Date().toISOString(), source: file};
  const isVideo = VIDEO_EXT.has(ext) || (Number(info.format && info.format.duration) > 0.5 && !['image2', 'png_pipe', 'jpeg_pipe', 'webp_pipe', 'gif'].includes(info.format.format_name));
  if (!isVideo) {
    let w = v.width, h = v.height;
    const big = Math.max(w, h) > MAX_SIDE;
    const size = fs.statSync(file).size;
    let out;
    if (IMAGE_KEEP.has(ext) && !big && size <= MAX_FILE) { out = path.join(MEDIA, id + (ext === '.jpeg' ? '.jpg' : ext)); fs.copyFileSync(file, out); }
    else {
      const scale = big ? MAX_SIDE / Math.max(w, h) : 1; w = Math.round(w * scale); h = Math.round(h * scale);
      const alpha = /a|rgba|ya/.test(v.pix_fmt || '') && !/yuv/.test(v.pix_fmt || '');
      out = path.join(MEDIA, id + (alpha ? '.png' : '.jpg'));
      run(FFMPEG, ['-v', 'error', '-y', '-i', file, '-vf', `scale=${w}:${h}:flags=lanczos`, ...(alpha ? [] : ['-q:v', '2']), '-frames:v', '1', out]);
      if (scale < 1) entry.scale = scale;
    }
    if (fs.statSync(out).size > MAX_FILE) die(`${path.basename(out)} is ${mb(fs.statSync(out).size)} after preparing; the limit is ${mb(MAX_FILE)}. Export a smaller copy first.`);
    Object.assign(entry, {kind: 'image', w, h, src: 'media/' + path.basename(out)});
    console.log(`  + ${id}: ${label} · image ${w}×${h} · ${mb(fs.statSync(out).size)}`);
    return entry;
  }
  const [n, d] = String(v.avg_frame_rate || v.r_frame_rate || '25/1').split('/').map(Number);
  const fps = Math.round((n / (d || 1)) * 1000) / 1000 || 25;
  const dur = Number(info.format.duration || v.duration || 0);
  let w = v.width, h = v.height;
  const rot = Number(((v.side_data_list || []).find(s => s.rotation != null) || {}).rotation || (v.tags && v.tags.rotate) || 0);
  if (Math.abs(rot) === 90) [w, h] = [h, w];
  if (w > 1920) { h = Math.round(h * 1920 / w / 2) * 2; w = 1920; }
  const out = path.join(MEDIA, id + '.mp4');
  const hasAudio = (info.streams || []).some(s => s.codec_type === 'audio');
  const gop = Math.max(1, Math.round(fps / 2));
  let crf = 20, size = Infinity;
  while (crf <= 34) {
    process.stdout.write(`  … encoding ${label} (crf ${crf})\n`);
    run(FFMPEG, ['-v', 'error', '-y', '-i', file, '-map', '0:v:0', ...(hasAudio ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k'] : ['-an']),
      '-vf', `scale=${w}:${h}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-g', String(gop), '-keyint_min', String(gop), '-sc_threshold', '0',
      '-movflags', '+faststart', out]);
    size = fs.statSync(out).size; if (size <= MAX_FILE) break; crf += 3;
  }
  if (size > MAX_FILE) die(`${label} is still ${mb(size)} at the lowest quality tried. Cut it into parts first.`);
  const poster = path.join(MEDIA, id + '.poster.jpg');
  run(FFMPEG, ['-v', 'error', '-y', '-ss', String(Math.min(1, dur / 10)), '-i', out, '-frames:v', '1', '-q:v', '3', poster]);
  const beatsFile = [file.replace(/\.[^.]+$/, '.beats.json'), file + '.beats.json'].find(p => fs.existsSync(p));
  let beats;
  if (beatsFile) { try { beats = JSON.parse(fs.readFileSync(beatsFile, 'utf8')).filter(b => b && typeof b.a === 'number' && typeof b.b === 'number').map(b => ({label: String(b.label || ''), a: b.a, b: b.b})); } catch (e) { console.warn(`  ! ignored ${beatsFile}: not a list of {label, a, b}`); } }
  Object.assign(entry, {kind: 'video', w, h, fps, dur: Math.round(dur * 1000) / 1000, src: 'media/' + path.basename(out), poster: 'media/' + path.basename(poster), beats});
  console.log(`  + ${id}: ${label} · video ${w}×${h} · ${fps} fps · ${dur.toFixed(2)} s · ${mb(size)}${beats ? ' · ' + beats.length + ' beats' : ''}`);
  return entry;
}

const CAPS = {db: {}, user: {scopes: ['profile']}, comments: {}, assets: {upload: 'interact'}};
function publishHelp(state, newFiles) {
  const files = [{as: 'index.html', path: path.join(OUT, 'index.html')}, ...newFiles.flatMap(f => [f.src, f.poster].filter(Boolean).map(s => ({as: s, path: path.join(OUT, s)})))];
  console.log('\nPublish with the claude-artifacts server:');
  if (!state.url) {
    console.log(`  publish_files  title: ${JSON.stringify(state.title)}, icon: "pencil", files: ${JSON.stringify(files)}`);
    console.log(`  then declare_capabilities with capabilities: ${JSON.stringify(CAPS)}`);
    console.log(`  then: node ${JSON.stringify(fileURLToPath(import.meta.url))} --out ${JSON.stringify(OUT)} --published <url> --slug <slug>`);
  } else {
    console.log(`  publish_files  slug: ${JSON.stringify(state.slug || state.url)}, base_version: <from get_artifact>, files: ${JSON.stringify(files)}  (patch mode keeps the rest)`);
  }
}

let state = load();
if (opt.published) {
  if (!state) die('no desk.json in --out');
  state.url = opt.published.replace(/#.*$/, ''); if (opt.slug) state.slug = opt.slug;
  save(state); render(state); console.log(`Saved the desk's url: ${state.url}. index.html now carries it: republish index.html once.`); process.exit(0);
}
if (opt.link) {
  if (!state || !state.url) die('the desk has no url yet: publish it, then run --published <url>');
  if (!state.files.some(f => f.id === opt.link)) die(`no file with id ${opt.link}; ids: ${state.files.map(f => f.id).join(', ')}`);
  console.log(state.url + '#open-' + encodeURIComponent(opt.link)); process.exit(0);
}
if (opt.asset) {
  if (!state) die('no desk.json in --out');
  const [id, ids] = opt.asset.split('='); const [asset, poster] = String(ids || '').split(',');
  const f = state.files.find(x => x.id === id); if (!f) die(`no file with id ${id}`);
  if (!/^[0-9a-f]{16,64}$/i.test(asset || '')) die('give the asset id the upload returned (opaque_id)');
  f.asset = asset; if (poster) f.posterAsset = poster;
  save(state); render(state);
  const doc = {id: f.id, label: f.label, group: f.group || null, kind: f.kind, w: f.w, h: f.h, fps: f.fps || null, dur: f.dur || null, added: f.added, src: f.asset, poster: f.posterAsset || null, beats: f.beats || null};
  fs.mkdirSync(path.join(OUT, 'live'), {recursive: true});
  const lp = path.join(OUT, 'live', f.id + '.json'); fs.writeFileSync(lp, JSON.stringify(doc, null, 2) + '\n');
  console.log(`Announce it (no republish): db_write  slug: ${JSON.stringify(state.slug || state.url)}, ops: [{"op": "set", "path": "rounds/${f.id}", "data": <contents of ${lp}>}]`);
  if (state.url) console.log(`Link: ${state.url}#open-${encodeURIComponent(f.id)}`);
  process.exit(0);
}
if (!opt.append && !opt.files.length && opt.credit && state) { state.credit = opt.credit; save(state); render(state); console.log(`Credit line is now "by ${opt.credit}". Republish index.html.`); process.exit(0); }
if (!opt.append) {
  if (state && state.files.length && !opt.files.length) { render(state); console.log('index.html rebuilt from desk.json.'); process.exit(0); }
  if (state) die('this folder already has a desk: use --append to add files');
  if (!opt.title) die('--title is required for a new desk');
  state = {title: opt.title, credit: opt.credit ?? settings.credit ?? '', key: opt.key || slugify(opt.title) + '-' + Date.now().toString(36), url: null, slug: null, files: []};
} else if (!state) die('no desk.json in --out: build the desk first (without --append)');
if (opt.credit && opt.append) state.credit = opt.credit;
fs.mkdirSync(OUT, {recursive: true});
console.log(`Desk: ${state.title}`);
const added = [];
for (const spec of opt.files) { const e = prepare(spec, state); if (opt.live) e.live = true; state.files.push(e); added.push(e); }
save(state); render(state);
if (opt.live) {
  if (!state.url) die('a live round needs a published desk: publish first');
  const up = added.flatMap(f => [{name: path.basename(f.src), path: path.join(OUT, f.src)}, ...(f.poster ? [{name: path.basename(f.poster), path: path.join(OUT, f.poster)}] : [])]);
  console.log(`\nLive round (no republish). 1) upload_asset  slug: ${JSON.stringify(state.slug || state.url)}, files: ${JSON.stringify(up)}`);
  for (const f of added) console.log(`2) node ${JSON.stringify(fileURLToPath(import.meta.url))} --out ${JSON.stringify(OUT)} --asset ${f.id}=<asset id of ${path.basename(f.src)}>${f.poster ? ',<asset id of ' + path.basename(f.poster) + '>' : ''}`);
} else publishHelp(state, added);
