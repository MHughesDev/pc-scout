import { bounded } from '../components/claims/store.js';
import { configuration,driveBook } from './configurations.js';
try {
  const file = process.argv[2];
  const book = driveBook();
  const request = file ? JSON.parse(bounded(file,256000)) : {};
  console.log(JSON.stringify({ ...book.summary, reference:request.lookup ? book.find(request.lookup) : undefined,
    installation:request.assembly ? configuration(request.assembly) : undefined }));
} catch { console.error('Invalid storage evidence'); process.exitCode=1; }
