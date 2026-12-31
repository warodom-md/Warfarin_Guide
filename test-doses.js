#!/usr/bin/env node
// Dose tests: type extreme values into the planner and read what it shows.
// Expected values follow the rules the app itself states; change them only when the source changes.
// Run: node test-doses.js   ($CHROME = path to a Chromium browser)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const PAGE = path.resolve(__dirname, 'warfarin-planner.html');
const BROWSERS = [
  process.env.CHROME || '',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Runs inside the page
async function inPage() {
  const fails = [];
  let count = 0;
  const $ = (id) => document.getElementById(id);
  const all = (s) => [...document.querySelectorAll(s)];
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '(missing)');
  const fire = (el) => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const set = (el, v) => { (typeof el === 'string' ? $(el) : el).value = v; fire(typeof el === 'string' ? $(el) : el); };
  const pick = (name, v) => document.querySelector(`input[name="${name}"][value="${v}"]`).click();
  const mode = (m) => document.querySelector(`[data-mode-set="${m}"]`).click();
  const check = (name, ok, got) => {
    count++;
    if (!ok) fails.push(`${name}\n      shows: ${String(got).slice(0, 200)}`);
    const shown = text($(document.body.dataset.mode === 'simple' ? 'sOut' : 'out'));
    const bad = shown.match(/.{0,60}(NaN|Infinity|undefined|(?<![\d.] ?|[A-Za-z₀-₉])-\d+(\.\d+)? ?(IU|mL|mg)\b).{0,30}/);
    if (bad) fails.push(`${name}: impossible number on screen\n      shows: ${bad[0]}`);
  };

  // ---- Simple view ----
  mode('simple');
  const week = () => all('#sOut .sm-week .sm-wd');
  const newDose = () => parseFloat(text(document.querySelector('#sOut .sm-tiles .tile .v')));
  const exports_ = () => all('#sPrint, #sPng, #sCopy').length;

  for (const w of ['', '0', '-35']) {
    set('sW', w);
    check(`Weekly dose "${w}": no schedule`, week().length === 0, `${week().length} days`);
  }
  for (const w of ['0.25', '1', '7', '13.75', '14', '35', '70', '70.25', '140', '500', '9999']) {
    set('sW', w);
    const off = Math.abs(newDose() - w) > w * 0.1;
    check(`Weekly dose ${w}: 7 days shown`, week().length === 7, `${week().length} days`);
    check(`Weekly dose ${w}: warned if tablets give ${newDose()} mg`, !off || /does not give the dose/.test(text($('sOut'))), 'no warning');
    check(`Weekly dose ${w}: unusual-dose warning`, (w < 14 || w > 70) === /unusually/.test(text($('sOut'))), /unusually/.test(text($('sOut'))) ? 'warning' : 'no warning');
  }
  set('sW', '35');

  const hint = () => text($('sHint'));
  for (const v of ['', '0', '-2']) {
    set('sInr', v);
    check(`INR "${v}": no suggested change`, /Enter today/.test(hint()), hint());
  }
  set('sInr', '8.9');
  check('INR 8.9: print, PNG and copy offered', exports_() === 3, `${exports_()} buttons`);
  for (const v of ['8.95', '9', '9.1', '25']) {
    set('sInr', v);
    check(`INR ${v}: print, PNG and copy off`, exports_() === 0 && $('sOut').classList.contains('no-sheet'), `${exports_()} buttons`);
  }
  for (const v of ['5', '8.9']) {
    set('sInr', v);
    const next = text(all('#sOut .sm-tiles .tile')[2]);
    check(`INR ${v}: no routine follow-up date`, /Before restarting/.test(next), next);
  }
  for (const v of ['8.95', '9', '25']) {
    set('sInr', v);
    check(`INR ${v}: no weekly schedule, recheck in 24 h`, week().length === 0 && /24 h/.test(text($('sOut'))), text($('sOut')));
  }
  // ---- An INR that is emptied takes its dose change and its schedule with it ----
  for (const v of ['1.5', '3.6', '6', '9.5']) {
    set('sInr', v);
    set('sInr', '');
    const on = () => `${week().length} days, ${exports_()} buttons`;
    check(`INR ${v} emptied: no schedule, print off`, week().length === 0 && exports_() === 0 && $('sOut').classList.contains('no-sheet'), on());
    check(`INR ${v} emptied: no dose change left selected`, !document.querySelector('#sAdj [aria-pressed="true"]'), text(document.querySelector('#sAdj [aria-pressed="true"]')));
  }
  document.querySelector('#sAdj [data-p="0"]').click();
  check('INR emptied, then Same tapped: same-dose schedule', week().length === 7 && newDose() === 35, `${week().length} days, ${newDose()}`);
  set('sInr', '3.6');
  check('New INR after an emptied one: change suggested', week().length === 7 && newDose() < 35, newDose());
  set('sInr', '');

  pick('sbl', 'major');
  check('Serious bleeding: no weekly schedule', week().length === 0 && /Serious bleeding/.test(text($('sOut'))), `${week().length} days`);
  pick('sbl', 'minor');
  check('Minor bleeding: no increase selected', !document.querySelector('#sAdj .up[aria-pressed="true"]'), 'an increase is pressed');
  pick('sbl', 'none');

  const stock = all('#tabs input[type=checkbox]').filter(e => e.id !== 'halves' && e.checked);
  stock.forEach(e => e.click());
  set('sW', '35');
  check('No tablet strength in stock: no schedule', week().length === 0, `${week().length} days`);
  stock.forEach(e => e.click());

  // ---- Detailed view ----
  mode('detailed');
  const out = () => text($('out'));
  const days = all('#days input');
  days.forEach(d => set(d, '5'));
  for (const v of ['0', '-1']) {
    set('inr', v);
    check(`Detailed, INR "${v}": no dose increase advised`, !/Increase weekly dose|↑/.test(out()), out().match(/.{0,40}(Increase weekly dose|↑).{0,40}/)?.[0]);
  }
  set('inr', '8.9');
  check('Detailed, INR 8.9: copy offered', !!$('copyBtn'), 'no button');
  set('inr', '9');
  check('Detailed, INR 9: print and copy off', !$('copyBtn') && $('out').classList.contains('no-sheet'), 'still offered');

  set('inr', '2.5'); set(days[0], '-50');
  check('Detailed, -50 mg typed for Monday: no negative weekly total', !/-\d/.test(text($('wkCur'))), text($('wkCur')));
  set(days[0], '5');

  pick('sit', 'bleed'); pick('bsev', 'major');
  const pcc = () => text($('out').querySelector('.acts'));
  for (const [inr, wt, want] of [['3', '60', /1500 IU/], ['5', '60', /2100 IU/], ['7', '60', /3000 IU/], ['7', '300', /5000 IU/]]) {
    set('inr', inr); set('wt', wt);
    check(`Major bleeding, INR ${inr}, ${wt} kg: PCC dose`, want.test(pcc()), pcc());
  }
  for (const wt of ['', '0', '-60']) {
    set('inr', '7'); set('wt', wt);
    check(`Major bleeding, weight "${wt}": no weight-based PCC or FFP amount`, !/(^|\D)-?\d+ IU 4F|(^|\D)0 IU|-\d+ ?(IU|mL)|0–0 mL/.test(pcc()), pcc());
  }

  // Bridging doses come from the weight (mechanical mitral valve = bridging advised)
  pick('sit', 'proc');
  set('ind', 'mmv');
  for (const wt of ['60', '0', '-60']) {
    set('wt', wt);
    const neg = out().match(/.{0,40}(?<![\d.] ?)-\d+ mg.{0,30}/);
    check(`Bridging, weight "${wt}": no negative enoxaparin dose`, /enoxaparin/i.test(out()) && !neg, neg ? neg[0] : 'no bridging text');
  }

  // ---- INR 9 or higher, Detailed: warfarin is stopped, so no new dose ----
  const newCase = () => document.querySelector('.top [data-new]').click();
  const tile = (name) => text(all('#out .tiles .tile').find(e => text(e).startsWith(name)));
  const card = () => text(document.querySelector('#out .act'));
  newCase();
  days.forEach(d => set(d, '5'));
  for (const s of ['opd', 'ipd']) for (const v of ['8.95', '9', '25']) {
    pick('setting', s); set('inr', v);
    check(`Detailed ${s}, INR ${v}: no new dose or schedule`, !all('#out .sched').length && !$('pctOv') && !/\d/.test(tile('New weekly dose').replace('INR', '')) && !/schedule below|as above/.test(out()), tile('New weekly dose'));
  }
  set('inr', '8.9');
  check('Detailed, INR 8.9: schedule shown', all('#out .sched .d').length === 7, 'no schedule');

  // ---- The two views never hold different values ----
  const both = () => `Simple ${$('sW').value} mg, INR ${$('sInr').value}, ${$('sTgt').value}; Detailed ${text($('wkCur'))}, INR ${$('inr').value}`;
  const detW = () => (text($('wkCur')).match(/^Weekly ([\d.]+)/) || [])[1] || '';
  newCase(); mode('simple');
  set('sW', '35'); set('sInr', '2.5'); mode('detailed');
  check('Simple to Detailed: first patient', detW() === '35' && $('inr').value === '2.5', both());
  mode('simple'); set('sW', '14'); set('sInr', '4.2'); set('sTgt', '2.5-3.5'); mode('detailed');
  check('Simple to Detailed: second patient', detW() === '14' && $('inr').value === '4.2' && /2.5–3.5/.test(tile('INR today')), both());
  days.forEach(d => set(d, '6')); set('inr', '1.4'); set('tgt', '2-3'); mode('simple');
  check('Detailed to Simple: third patient', $('sW').value === '42' && $('sInr').value === '1.4' && $('sTgt').value === '2-3', both());
  set('sW', ''); set('sInr', ''); mode('detailed');
  check('Boxes emptied in Simple are empty in Detailed', !detW() && $('inr').value === '', both());
  set(days[0], '7'); set(days[1], '3'); mode('simple'); mode('detailed');
  check('Daily pattern kept when nothing changed', days[0].value === '7' && days[1].value === '3', days.map(d => d.value).join(','));
  mode('simple'); pick('sbl', 'major'); mode('detailed');
  check('Serious bleeding carried to Detailed', document.querySelector('[name=sit]:checked').value === 'bleed' && document.querySelector('[name=bsev]:checked').value === 'major', out());
  mode('simple'); pick('sbl', 'none'); mode('detailed');
  check('Bleeding cleared in Simple is cleared in Detailed', document.querySelector('[name=sit]:checked').value === 'maint', out());
  pick('sit', 'bleed'); pick('bsev', 'ich'); mode('simple');
  check('ICH in Detailed: no schedule in Simple', week().length === 0, `${week().length} days`);
  mode('detailed');
  check('ICH kept after a look at Simple', document.querySelector('[name=bsev]:checked').value === 'ich', 'changed');
  newCase(); mode('simple'); set('sW', '21'); newCase(); mode('detailed');
  check('New case: nothing left in either view', !detW() && $('sW').value === '' && $('inr').value === '', both());
  mode('simple'); set('sW', '21'); set('sInr', '3.6'); newCase(); set('sW', '21');
  check('New case after an INR: schedule without an INR', week().length === 7, `${week().length} days`);
  newCase(); set('sW', '28'); set('sInr', '2.5'); mode('detailed'); set('inr', ''); mode('simple');
  check('INR emptied in Detailed: no schedule in Simple', week().length === 0 && $('sInr').value === '', `${week().length} days`);
  newCase(); mode('detailed');

  // ---- New interacting drug or a change set by hand: the Warfarin card matches the new weekly dose ----
  const agrees = () => {
    const pct = Math.round(parseFloat((tile('New weekly dose').match(/mg\/wk([+-]?\d+)%/) || [])[1]));
    const c = card();
    if (/Decide the dose yourself/.test(c) || /INR trend says/.test(c)) return pct > 0 && c.includes(pct + '%');
    if (/^WarfarinHold/.test(c)) return pct === 0 ? !/lower|higher|reduced/.test(c) || /same/.test(c) : pct < 0 ? /lower|reduced/.test(c) : /higher/.test(c);
    if (pct === 0) return !/Reduce|Increase/.test(c);
    return c.includes((pct > 0 ? 'Increase about ' : 'Reduce about ') + Math.abs(pct) + '%') || (pct === -10 && /Reduce ~10%/.test(c));
  };
  for (const drug of ['', 'Amiodarone 200 mg', 'Rifampicin 600 mg', 'Metronidazole 400 mg\nFluconazole 200 mg']) {
    for (const prev of ['', '1.2']) {
      for (const v of ['1.4', '1.8', '2.6', '3.3', '4.5', '6']) {
        newCase();
        set('hx', 'Warfarin 5 mg daily\n' + drug); $('parseBtn').click();
        set('inr', v);
        if (prev) { set('inrPrev', prev); set('inrGap', '2'); }
        for (let s; (s = all('#ixList select').find(e => e.value !== 'new'));) set(s, 'new');
        const name = `${drug.replace('\n', ' + ') || 'No drug'}, INR ${prev ? prev + ' to ' : ''}${v}`;
        check(name + ': card matches the dose', agrees(), card() + ' / ' + tile('New weekly dose'));
        if (/Amio|Metro/.test(drug)) check(name + ': no booster', !/booster/i.test(out()), 'booster suggested');
        for (const o of ['-20', '0', '10']) {
          set('pctOv', o);
          check(`${name}, ${o}% by hand: card matches the dose`, agrees(), card() + ' / ' + tile('New weekly dose'));
        }
        set('pctOv', 'auto');
        const en = card();
        $('langBtn').click();
        const left = card().replace(/Warfarin|INR|Thai HA|UW Health|CHEST|ASH/g, '').match(/[A-Za-z]{4,}/);
        check(name + ': card in Thai', !left, card());
        $('langBtn').click();
        check(name + ': card back in English', card() === en, card());
      }
    }
  }

  // ---- "Newly started?" can be answered in the drug list as well as in the Plan ----
  const asks = () => all('#out [data-pend]').length;
  const readNew = () => { newCase(); set('hx', 'Warfarin 5 mg daily\nINR 2.6\nAmiodarone 200 mg started today\nFluconazole 200 mg started today'); $('parseBtn').click(); };
  readNew();
  check('Two new drugs read: both asked about, dose unchanged', asks() === 2 && !/-\d+%/.test(tile('New weekly dose')), asks() + ' / ' + tile('New weekly dose'));
  set(document.querySelector('#ixList select[data-ix=amio]'), 'new');
  check('Amiodarone answered in the drug list: only the other drug still asked about', asks() === 1 && !/Is Amiodarone newly/.test(out()) && /-30%/.test(tile('New weekly dose')), asks() + ' / ' + out().slice(0, 200));

  // ---- Undo after New case brings back both views ----
  newCase(); mode('simple'); set('sW', '28'); set('sInr', '3.4'); mode('detailed'); set('inr', '3.6');
  newCase();
  [...$('toast').querySelectorAll('button')].forEach(b => b.click());
  check('Undo after New case: Detailed restored', detW() === '28' && $('inr').value === '3.6', both());
  mode('simple');
  check('Undo after New case: Simple follows the latest INR', $('sW').value === '28' && $('sInr').value === '3.6', both());

  return { count, fails };
}

async function main() {
  const exe = BROWSERS.find(p => p && fs.existsSync(p));
  if (!exe) throw new Error('No Edge or Chrome found.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-dose-'));
  const browser = spawn(exe, [
    '--headless=new', '--disable-gpu', ...(process.env.CHROME ? ['--no-sandbox'] : []), '--no-first-run',
    '--remote-debugging-port=0', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--user-data-dir=${profile}`, '--window-size=1280,1000', pathToFileURL(PAGE).href,
  ], { stdio: 'ignore' });

  try {
    let port, target;
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(100);
      try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch (e) {}
    }
    for (let i = 0; i < 50 && !target; i++) {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(t => t.type === 'page' && t.url.startsWith('file:'));
      if (!target) await sleep(100);
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    await sleep(3000); // let the page set itself up

    const res = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('dose tests timed out')), 90000);
      ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id === 1) { clearTimeout(timer); resolve(msg); } };
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(${inPage})()`, returnByValue: true, awaitPromise: true } }));
    });
    ws.close();
    const out = res.result && !res.result.exceptionDetails && res.result.result.value;
    if (!out) throw new Error(JSON.stringify(res.result?.exceptionDetails?.exception?.description || res));

    out.fails.forEach(f => console.log('FAIL  ' + f));
    console.log(`\n${out.count} dose checks, ${out.fails.length} failures`);
    process.exitCode = out.fails.length ? 1 : 0;
  } finally {
    browser.kill('SIGKILL');
    await sleep(500);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((e) => { console.error('Test error:', e.message); process.exit(1); });
