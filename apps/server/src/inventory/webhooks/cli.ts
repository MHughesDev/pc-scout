import { merchantReceiver } from './receiver.js';

if (process.platform !== 'win32') process.umask(0o077);
const mode = process.argv[2];
try {
  if (process.argv.length !== 3 || (mode !== '--check' && mode !== '--listen')) throw Error();
  const port = Number(process.env.PC_SCOUT_HOOK_PORT ?? '8790');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error();
  const app = merchantReceiver(process.env);
  if (mode === '--check') {
    await app.ready();
    await app.close();
    console.log(JSON.stringify({ configured: true, listening: false }));
  } else {
    await app.listen({ host: '127.0.0.1', port });
    const stop = () => { void app.close(); };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    console.log(JSON.stringify({ listening: true, port }));
  }
} catch {
  console.error('Merchant receiver unavailable. Check the local configuration in docs/MERCHANT_WEBHOOKS.md.');
  process.exitCode = 2;
}
