import { once } from 'node:events';
import { createField } from '../../server.js';
import { openBook } from '../../logbook/database.js';
import { clock, seedBook } from './fixtures.js';

// 每个画像/探针都使用独立的内存账册，固定种子与可控时钟，
// 保证两份构建面对的业务输入逐字节一致。
export async function serve(folder) {
  let now = clock.start;
  const book = openBook(':memory:', () => new Date(now));
  seedBook(book);
  const web = createField(book, folder);
  await new Promise((resolve) => {
    web.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + web.address().port;
  return {
    origin,
    book,
    setClock(value) { now = value; },
    async post(action, request, data) {
      const response = await fetch(origin + '/api/write/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request, data }),
      });
      return { status: response.status, body: await response.json() };
    },
    async get(path) {
      const response = await fetch(origin + path);
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve) => web.close(resolve));
      book.close();
    },
  };
}
