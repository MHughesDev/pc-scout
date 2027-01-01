import { enrollInventory, publish, recover } from './archive.js';

const [action, first, second, market, ...extra] = process.argv.slice(2);
if (action === 'enroll' && first && second === undefined) {
  enrollInventory(first);
  console.log('Enrolled. Publish the first release before relying on recovery.');
} else if (action === 'publish' && first && second && !extra.length) {
  console.log(JSON.stringify(publish(first, second, market)));
} else if (action === 'recover' && first && second && market === undefined) {
  console.log(JSON.stringify(recover(first, second)));
} else throw new Error('See docs/ARCHIVE.md for offline archive commands');
