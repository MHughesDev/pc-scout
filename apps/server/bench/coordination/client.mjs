import { parentPort, workerData } from 'node:worker_threads';

// Synthetic workers receive neither a database path nor a transport.
export function calculate(ticket, owner) {
  if (ticket.owner !== owner || !Number.isSafeInteger(ticket.id)) throw Error('Misdirected ticket');
  return { ticket, price: 10_000 + ticket.id * 2 + ticket.generation };
}

if (parentPort && workerData?.trial === 'local-only') {
  parentPort.on('message', ticket => parentPort.postMessage(calculate(ticket, workerData.owner)));
}
