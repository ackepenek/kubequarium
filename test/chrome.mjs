// Starts headless Chrome, runs a test in it, and stops it.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const out = resolve(process.argv[2] || '.');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function inChrome(test) {
  const profile = await mkdtemp(join(tmpdir(), 'kubequarium-'));
  const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', ...(process.env.GPU ? ['--use-angle=gl-egl', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--window-size=1400,850', 'about:blank']);
  const errors = [];
  let failed = false;
  try {
    const port = await new Promise((ok, no) => {
      let text = '';
      chrome.stderr.on('data', (d) => { text += d; const m = text.match(/127\.0\.0\.1:(\d+)/); if (m) ok(m[1]); });
      chrome.on('exit', () => no(new Error(`Chrome stopped: ${text}`)));
      setTimeout(() => no(new Error('Chrome did not start')), 15000).unref();
    });
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    const open = new Map();
    let serial = 0;
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) { open.get(m.id)(m); open.delete(m.id); }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(JSON.stringify(m.params.args.map((a) => a.value || a.description)));
    };
    const send = (method, params = {}) => new Promise((r) => { open.set(++serial, r); ws.send(JSON.stringify({ id: serial, method, params })); });
    const run = async (expression) => {
      const { result } = await send('Runtime.evaluate', { expression, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
      return result.result.value;
    };
    // No fixed waits: asks until the expression is true. A page that is on its way gives an error.
    const until = async (expression, ms = 10_000) => {
      for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await run(`Boolean(${expression})`).catch(() => false)) return true;
      return false;
    };
    const codes = { Enter: 13, Escape: 27, Tab: 9, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };
    const press = async (...keys) => {
      for (const key of keys) for (const type of ['keyDown', 'keyUp']) {
        const text = key === 'Enter' ? '\r' : key.length === 1 ? key : '';
        await send('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: codes[key] || 0, ...(type === 'keyDown' && text && { text }) });
      }
    };
    const size = (width, height, deviceScaleFactor = 1) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
    const shot = async (name) => writeFile(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'));
    const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed = true; };
    await send('Runtime.enable'); await send('Page.enable');
    await test({ send, run, until, press, size, shot, check });
    check('no browser errors', errors.length === 0);
    errors.forEach((e) => console.log(e));
  } catch (error) {
    console.log('FAIL', error.message); failed = true;
  } finally {
    const gone = new Promise((r) => chrome.on('exit', r));
    chrome.kill(); await gone;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return !failed;
}
