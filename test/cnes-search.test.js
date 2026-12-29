'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const UNIT = { codigo_cnes: 12505, nome_fantasia: 'HOSPITAL A', codigo_municipio: 330330 };

// open data api with a single establishment, "500" fails
const cnesApi = http.createServer((request, response) => {
  const code = request.url.split('/').pop();
  response.statusCode = { 12505: 200, 500: 500 }[code] || 404;
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(code === '12505' ? UNIT : {}));
});

const Dictionary = {};

test.before(async () => {
  await new Promise(resolve => cnesApi.listen(0, '127.0.0.1', resolve));

  // the url is read when the model is loaded
  require('../server/config.json').cnes = { url: `http://127.0.0.1:${cnesApi.address().port}` };
  const serverPath = path.resolve(__dirname, '../server/server.js');
  require.cache[serverPath] = {
    id: serverPath,
    filename: serverPath,
    loaded: true,
    exports: { utils: { apiError: { getError: code => Object.assign(new Error(code), { code }) } } }
  };
  require('../common/models/import-treatment-dictionary')(Dictionary);
});

test.after(() => cnesApi.close());

// the remote method answers through the callback and, when it returns a promise, through the promise too
async function answers(q) {
  const received = [];
  await new Promise(resolve => {
    const returned = Dictionary.cnesSearch(undefined, q, undefined, undefined, undefined, undefined, {}, (error, result) => {
      received.push({ error, result });
      setImmediate(resolve);
    });
    if (returned && typeof returned.then === 'function') {
      returned.then(result => received.push({ result }));
    }
  });
  return received;
}

test('answers once when searching an existing CNES code', async () => {
  const received = await answers('0012505');
  assert.equal(received.length, 1);
  assert.equal(received[0].result.units[0].cnes, '0012505');
});

test('answers once when the CNES code does not exist', async () => {
  const received = await answers('9999999');
  assert.equal(received.length, 1);
  assert.deepEqual(received[0].result.units, []);
});

test('answers once when CNES is unavailable', async () => {
  const received = await answers('500');
  assert.equal(received.length, 1);
  assert.equal(received[0].error.code, 'EXTERNAL_API_CONNECTION_ERROR');
});
