import { setTimeout } from 'node:timers/promises';
import { writerUnavailable } from '../inventory/database.js';

const delays = [15, 45, 125];

/** For one synchronous queue transaction only. Never enclose network work,
 * completed writes or notification callbacks in this retry boundary. */
export async function retryWriter<T>(write: () => T, onBusy?: () => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return write(); }
    catch (error) {
      const delay = delays[attempt];
      if (delay === undefined || !writerUnavailable(error)) throw error;
      onBusy?.();
      await setTimeout(delay);
    }
  }
}
