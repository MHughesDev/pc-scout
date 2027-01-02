// Drive a throwaway headless Chrome over an inherited pipe, never a debugging port.
// Node 22, no browser package, persistent session or system profile required.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export async function withBrowser(exercise) {
  const profile = await mkdtemp(join(tmpdir(), 'pc-scout-browser-'));
  const chrome = spawn(process.env.PC_SCOUT_CHROME || 'google-chrome', [
    '--remote-debugging-pipe', '--headless', '--no-first-run', '--disable-gpu', '--disable-sync',
    '--disable-background-networking', '--disable-extensions', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const pending = new Map();
  const fail = error => { for (const call of pending.values()) call.reject(error); };
  chrome.on('error', fail);
  chrome.on('exit', () => fail(new Error('Chrome exited before completing the journeys')));
  chrome.stdio[3].on('error', fail);
  let sequence = 0, buffer = '', sessionId;
  const events = [];
  chrome.stdio[4].setEncoding('utf8').on('data', chunk => {
    const frames = (buffer + chunk).split('\0');
    buffer = frames.pop();
    for (const frame of frames) {
      const message = JSON.parse(frame);
      if (message.method === 'Network.eventSourceMessageReceived') events.push(JSON.parse(message.params.data));
      const call = pending.get(message.id);
      if (!call) continue;
      if (message.error) call.reject(new Error(message.error.message));
      else call.resolve(message.result);
    }
  });
  async function send(method, params = {}) {
    const id = ++sequence;
    const task = Promise.withResolvers();
    pending.set(id, task);
    const timeout = setTimeout(() => task.reject(new Error('Chrome timeout · ' + method)), 30_000);
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    try { return await task.promise; }
    finally { clearTimeout(timeout); pending.delete(id); }
  }
  async function evaluate(fn, ...args) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: '(' + fn + ')(...' + JSON.stringify(args) + ')', awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
    await send('Network.enable');
    await send('Page.enable');
    await exercise({ send, evaluate, events });
  } finally {
    if (chrome.pid && chrome.exitCode === null && !chrome.signalCode) {
      const done = once(chrome, 'exit');
      chrome.kill();
      const timeout = setTimeout(() => chrome.kill('SIGKILL'), 2000);
      try { await done; } finally { clearTimeout(timeout); }
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
