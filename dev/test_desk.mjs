// ReviewDesk dev only: drives a built desk in headless Chrome with the mock runtime and checks the main flows.
//   node dev/test_desk.mjs <desk dir> <screenshot dir> [puppeteer-core path]
import {createRequire} from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
const [deskDir, shotDir, pptr] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const puppeteer = require(pptr || 'puppeteer-core');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(shotDir, {recursive: true});
const results = []; let shotN = 0;
const ok = (name, cond, extra) => { results.push([cond ? 'PASS' : 'FAIL', name, extra ?? '']); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra != null ? '  · ' + extra : '')); };
const browser = await puppeteer.launch({executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files']});
const page = await browser.newPage();
await page.setViewport({width: 1440, height: 900});
await page.emulateMediaFeatures([{name: 'prefers-color-scheme', value: process.env.SCHEME || 'light'}]);
const errors = [];
page.on('pageerror', e => errors.push(String(e.message || e)));
page.on('console', m => { if (m.type() === 'error' && !/_blob|ERR_FILE_NOT_FOUND|favicon/.test(m.text())) errors.push(m.text()); });
await page.evaluateOnNewDocument(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'mock-runtime.js'), 'utf8'));
const shot = async name => { const p = path.join(shotDir, String(++shotN).padStart(2, '0') + '_' + name + '.png'); await page.screenshot({path: p}); return p; };
const wait = ms => new Promise(r => setTimeout(r, ms));
await page.goto('file://' + path.resolve(deskDir, 'index.html'), {waitUntil: 'load'});
await wait(600);

// 1 load
ok('credit line', (await page.$eval('#credit', e => e.textContent)) === 'by Tarun');
ok('two tabs', (await page.$$eval('.tab', t => t.length)) === 2);
ok('opens the newest file (the still)', await page.$eval('#img', e => !e.hidden && e.complete && e.naturalWidth > 0));
ok('status says saved for everyone', /Saved for everyone|Loading/.test(await page.$eval('#status', e => e.textContent)), await page.$eval('#status', e => e.textContent));
await shot('loaded-image');

// 2 draw a box + an arrow, write a note, save with Enter
const stage = await page.$eval('#stage', e => { const r = e.getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height}; });
await page.keyboard.press('b');
await page.mouse.move(stage.x + stage.w * 0.55, stage.y + stage.h * 0.25); await page.mouse.down();
await page.mouse.move(stage.x + stage.w * 0.75, stage.y + stage.h * 0.38, {steps: 6}); await page.mouse.up();
await page.keyboard.press('a');
await page.mouse.move(stage.x + stage.w * 0.45, stage.y + stage.h * 0.6); await page.mouse.down();
await page.mouse.move(stage.x + stage.w * 0.56, stage.y + stage.h * 0.4, {steps: 6}); await page.mouse.up();
ok('draft has 2 marks', (await page.$eval('#what', e => e.textContent)).includes('Box + Arrow'), await page.$eval('#what', e => e.textContent));
ok('Done chip beside the marks', !!(await page.$('#doneChip')));
await shot('draft-marks');
await page.click('#doneChip');
await page.keyboard.type('Make the title land on the word.');
await page.keyboard.press('Enter');
await wait(200);
const notes1 = await page.evaluate(() => Object.values(window.__db.get('notes')));
ok('note saved to the database', notes1.length === 1 && notes1[0].marks.length === 2 && notes1[0].text.startsWith('Make'), JSON.stringify(notes1.map(n => [n.n, n.marks.length, n.by])));
ok('card shows the note', (await page.$$eval('.card', c => c.length)) === 1);
await shot('note-saved');

// 3 whole-file note
await page.click('#wholeText'); await page.keyboard.type('Colours look flat overall.'); await wait(1000);
ok('whole-image note saved', Object.values(await page.evaluate(() => window.__db.get('whole'))).some(w => w.text === 'Colours look flat overall.'));

// 4 video tab, speed, frame step, pin + note
await page.evaluate(() => [...document.querySelectorAll('.tab')].find(t => t.textContent.startsWith('Clip')).click());
await wait(800);
ok('video shown with transport', await page.$eval('#transport', e => !e.hidden) && await page.$eval('#vid', v => v.readyState >= 1));
await page.click('#speed'); await wait(100);
ok('speed menu opens', await page.$eval('#speedMenu', e => !e.hidden));
await shot('speed-menu');
await page.evaluate(() => [...document.querySelectorAll('#speedMenu button')].find(b => b.textContent.startsWith('0.5')).click());
ok('speed set to 0.5×', (await page.$eval('#vid', v => v.playbackRate)) === 0.5 && (await page.$eval('#speed', e => e.textContent)) === '0.5×');
await page.keyboard.press('>');
ok('> raises speed to 0.75×', (await page.$eval('#vid', v => v.playbackRate)) === 0.75);
await page.evaluate(() => { const v = document.querySelector('#vid'); v.currentTime = 2.0; }); await wait(300);
await page.keyboard.press('ArrowRight'); await wait(300);
const t1 = await page.$eval('#vid', v => v.currentTime);
ok('→ steps one frame', Math.abs(t1 - (2.0 + 1 / 25)) < 0.01, t1.toFixed(3));
ok('timecode reads 00:02:01', (await page.$eval('#tc', e => e.textContent)).startsWith('00:02:01'), await page.$eval('#tc', e => e.textContent));
await page.keyboard.press('p');
await page.mouse.click(stage.x + stage.w * 0.3, stage.y + stage.h * 0.4);
await page.click('#draftText'); await page.keyboard.type('Hold this frame longer.');
await page.click('#save'); await wait(200);
const vn = Object.values(await page.evaluate(() => window.__db.get('notes'))).find(n => n.text.startsWith('Hold'));
ok('video note keeps its time', vn && Math.abs(vn.t - t1) < 0.01 && vn.marks[0].k === 'pin', vn && vn.t);
ok('pin on the timeline', (await page.$$eval('#pins .pin', p => p.length)) === 1);
await shot('video-note');

// 5 mark done, Claude replies, filter
await page.evaluate(() => [...document.querySelectorAll('.card .acts button')].find(b => b.textContent === 'Mark done').click()); await wait(200);
ok('marked done in the database', Object.values(await page.evaluate(() => window.__db.get('notes'))).find(n => n.text.startsWith('Hold')).status === 'done');
await page.evaluate(id => { const d = window.__db.get('notes')[id]; window.__db.put('notes', id, {...d, reply: {text: 'Held it 12 frames longer in r02.', at: new Date().toISOString(), by: 'claude'}, status: 'done'}); }, vn.id); await wait(200);
await page.evaluate(() => [...document.querySelectorAll('.chip')].find(c => c.textContent.startsWith('Done')).click()); await wait(100);
ok('Claude reply shows on the card', (await page.$$eval('.reply', r => r.map(x => x.textContent))).some(t => t.includes('Held it 12 frames')));
await shot('claude-reply');
await page.evaluate(() => [...document.querySelectorAll('.chip')].find(c => c.textContent.startsWith('Open')).click());

// 6 send to Claude (all files)
await page.evaluate(() => [...document.querySelectorAll('.chip')].find(c => c.textContent === 'This file').click());
const sendLabel = await page.$eval('#send', b => b.textContent);
ok('send button counts open notes', /Send 2 open notes/.test(sendLabel), sendLabel);
await page.click('#send'); await wait(200);
ok('send asks first', await page.$eval('#dlg', d => d.open));
await shot('send-confirm');
await page.click('#dlgYes'); await wait(200);
const sent = await page.evaluate(() => window.__sent);
ok('sent one message to Claude', sent.length === 1 && sent[0].text.includes('#1') && sent[0].text.includes('Whole image'), sent[0] && sent[0].text.split('\n').length + ' lines');
console.log('---- sent text ----\n' + (sent[0] && sent[0].text) + '\n-------------------');

// 7 live round arrives
await page.evaluate(() => window.__db.put('rounds', 'r02-clip', {id: 'r02-clip', label: 'r02 clip', group: 'Clip', kind: 'video', w: 1920, h: 1080, fps: 25, dur: 8, added: new Date(Date.now() + 1000).toISOString(), src: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', poster: null}));
await wait(500);
ok('new version announced', /new version/i.test(await page.$eval('#toast', t => t.textContent)), await page.$eval('#toast', t => t.textContent));
ok('version list has 2 entries', (await page.$$eval('#ver option', o => o.length)) === 2);
await shot('live-round');

// 8 narrow screen
await page.setViewport({width: 400, height: 860}); await wait(300);
const sideScroll = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
ok('no sideways scroll at 400 px', !sideScroll);
await shot('phone');

ok('no script errors', errors.length === 0, errors.slice(0, 5).join(' | '));
await browser.close();
const fails = results.filter(r => r[0] === 'FAIL').length;
console.log(`\n${results.length - fails}/${results.length} checks passed`);
process.exit(fails ? 1 : 0);
