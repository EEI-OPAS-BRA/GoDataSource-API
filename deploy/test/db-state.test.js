'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MongoClient } = require('mongodb');

const {
  hasUsers,
  dbEmpty,
  migrationInProgress,
  setBackupLocation,
  migratedByImage,
  setMigratedImage,
  buildUri,
  buildUriFromDatasources,
  resolveConn
} = require('../lib/db-state');

const baseUri = process.env.GODATA_TEST_MONGO_URI;
const skip = baseUri ? false : 'GODATA_TEST_MONGO_URI is not set';
const dbName = `godata_sim_test_${crypto.randomBytes(4).toString('hex')}`;

async function withDb(fn, name = dbName) {
  const client = new MongoClient(baseUri);
  await client.connect();
  try {
    return await fn(client.db(name));
  } finally {
    await client.close();
  }
}

after(async () => {
  if (baseUri) {
    await withDb(db => db.dropDatabase());
    await withDb(db => db.dropDatabase(), `${dbName}_empty`);
    await withDb(db => db.dropDatabase(), `${dbName}_image`);
  }
});

test('dbEmpty is true until any collection has a document', { skip }, async () => {
  const conn = { uri: baseUri, dbName: `${dbName}_empty` };
  assert.strictEqual(await dbEmpty(conn), true);
  await withDb(db => db.createCollection('location'), conn.dbName);
  assert.strictEqual(await dbEmpty(conn), true);
  await withDb(db => db.collection('location').insertOne({ name: 'x' }), conn.dbName);
  assert.strictEqual(await dbEmpty(conn), false);
});

test('hasUsers is false on an empty db and true after one insert in user', { skip }, async () => {
  assert.strictEqual(await hasUsers({ uri: baseUri, dbName }), false);
  await withDb(db => db.collection('user').insertOne({ email: 'a@b.c' }));
  assert.strictEqual(await hasUsers({ uri: baseUri, dbName }), true);
});

test('migrationInProgress is true only when a migrationLog document has status Started', { skip }, async () => {
  assert.strictEqual(await migrationInProgress({ uri: baseUri, dbName }), false);
  await withDb(db => db.collection('migrationLog').insertOne({ status: 'Success' }));
  assert.strictEqual(await migrationInProgress({ uri: baseUri, dbName }), false);
  await withDb(db => db.collection('migrationLog').insertOne({ status: 'Started' }));
  assert.strictEqual(await migrationInProgress({ uri: baseUri, dbName }), true);
});

test('setBackupLocation changes it once and then reports unchanged', { skip }, async () => {
  await withDb(db => db.collection('systemSettings').insertOne({ dataBackup: { location: '/old', enabled: true } }));
  assert.deepStrictEqual(
    await setBackupLocation({ uri: baseUri, dbName, location: '/data/backups' }),
    { changed: true, previous: '/old' }
  );
  assert.deepStrictEqual(
    await setBackupLocation({ uri: baseUri, dbName, location: '/data/backups' }),
    { changed: false, previous: '/data/backups' }
  );
  const doc = await withDb(db => db.collection('systemSettings').findOne({}));
  assert.strictEqual(doc.dataBackup.location, '/data/backups');
  assert.strictEqual(doc.dataBackup.enabled, true);
});

test('migratedByImage matches only the version and revision recorded by setMigratedImage', { skip }, async () => {
  const conn = { uri: baseUri, dbName: `${dbName}_image` };
  const image = { version: '2026.10.0', revision: 'abc123' };
  assert.strictEqual(await migratedByImage({ ...conn, ...image }), false);
  await assert.rejects(setMigratedImage({ ...conn, ...image }), /no systemSettings document found/);
  await withDb(db => db.collection('systemSettings').insertOne({ dataBackup: { location: '/b' } }), conn.dbName);
  assert.strictEqual(await migratedByImage({ ...conn, ...image }), false);
  await setMigratedImage({ ...conn, ...image });
  assert.strictEqual(await migratedByImage({ ...conn, ...image }), true);
  assert.strictEqual(await migratedByImage({ ...conn, version: '2026.10.0-rc.4', revision: 'abc123' }), false);
  assert.strictEqual(await migratedByImage({ ...conn, version: '2026.10.0', revision: 'def456' }), false);
  const doc = await withDb(db => db.collection('systemSettings').findOne({}), conn.dbName);
  assert.strictEqual(doc.dataBackup.location, '/b');
  assert.strictEqual(doc.migratedByImage.version, '2026.10.0');
  assert.strictEqual(doc.migratedByImage.revision, 'abc123');
  assert.ok(doc.migratedByImage.date instanceof Date);
});

test('migratedByImage is false for an unknown or empty version or revision, even when recorded', { skip }, async () => {
  const conn = { uri: baseUri, dbName: `${dbName}_image` };
  for (const image of [
    { version: 'unknown', revision: 'abc123' },
    { version: '2026.10.0', revision: 'unknown' },
    { version: '', revision: 'abc123' },
    { version: '2026.10.0', revision: '' }
  ]) {
    await setMigratedImage({ ...conn, ...image });
    assert.strictEqual(await migratedByImage({ ...conn, ...image }), false, JSON.stringify(image));
  }
});

test('buildUri escapes special characters', () => {
  const password = 'p@ss:w/rd%#';
  const uri = buildUri({
    GODATA_MONGO_HOST: 'db.local',
    GODATA_MONGO_PORT: '27018',
    GODATA_MONGO_USER: 'us@er',
    GODATA_MONGO_PASSWORD: password
  });
  const parsed = new URL(uri);
  assert.strictEqual(decodeURIComponent(parsed.password), password);
  assert.strictEqual(decodeURIComponent(parsed.username), 'us@er');
  assert.strictEqual(parsed.host, 'db.local:27018');
  assert.strictEqual(parsed.searchParams.get('authSource'), 'admin');
});

test('buildUri uses the defaults', () => {
  assert.strictEqual(
    buildUri({ GODATA_MONGO_PASSWORD: 'x' }),
    'mongodb://godata:x@mongo:27017/?authSource=admin'
  );
});

test('print-uri round-trips a special-character password', () => {
  const password = 'p@ss:w/rd%#';
  const uri = buildUriFromDatasources({
    mongoDb: { host: 'h', port: 27017, database: 'd', user: 'u', password, authSource: 'admin' }
  });
  assert.strictEqual(decodeURIComponent(new URL(uri).password), password);
  assert.strictEqual(new URL(uri).searchParams.get('authSource'), 'admin');
});

test('print-uri without a user has no credentials', () => {
  assert.strictEqual(
    buildUriFromDatasources({ mongoDb: { host: 'h', port: 27017, database: 'd' } }),
    'mongodb://h:27017/'
  );
});

test('print-uri with the default user and an empty password has no credentials, as the LoopBack connector', () => {
  assert.strictEqual(
    buildUriFromDatasources({ mongoDb: { host: 'h', port: 27017, database: 'd', user: 'root', password: '', authSource: 'admin' } }),
    'mongodb://h:27017/'
  );
});

test('print-uri prefers a non-empty url as is', () => {
  const url = 'mongodb://u:p@x:1/db?replicaSet=r';
  assert.strictEqual(buildUriFromDatasources({ mongoDb: { url, host: 'h' } }), url);
});

test('CLI print-uri reads a datasources file', () => {
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbstate-'));
  try {
    const file = path.join(dir, 'datasources.json');
    fs.writeFileSync(file, JSON.stringify({ mongoDb: { host: 'h', port: 1, database: 'd' } }));
    const out = execFileSync(process.execPath, [path.join(__dirname, '../lib/db-state.js'), 'print-uri', '--datasources', file]);
    assert.strictEqual(out.toString(), 'mongodb://h:1/\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI print-uri never echoes a malformed datasources file', () => {
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbstate-'));
  try {
    const file = path.join(dir, 'datasources.json');
    fs.writeFileSync(file, '{\n  "mongoDb": {"user": "u", "password": s3cret-Mongo-Value}\n}\n');
    const res = spawnSync(process.execPath, [path.join(__dirname, '../lib/db-state.js'), 'print-uri', '--datasources', file],
      { encoding: 'utf8' });
    assert.notStrictEqual(res.status, 0);
    assert.ok(res.stderr.includes(file), res.stderr);
    assert.match(res.stderr, /line 2 column 40/);
    assert.ok(!res.stderr.includes('s3cret'), res.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function withDatasourcesFile(content, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbstate-'));
  try {
    const file = path.join(dir, 'datasources.json');
    fs.writeFileSync(file, JSON.stringify(content));
    return fn(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('resolveConn with --datasources takes the URI and the database from the file', () => {
  const password = 'p@ss:w/rd%#';
  withDatasourcesFile({ mongoDb: { host: 'h', port: 27017, database: 'gd', user: 'u', password, authSource: 'admin' } },
    file => {
      const conn = resolveConn({ datasources: file }, { GODATA_DB: 'from-env', GODATA_MONGO_PASSWORD: 'env-pw' });
      assert.strictEqual(conn.dbName, 'gd');
      assert.strictEqual(decodeURIComponent(new URL(conn.uri).password), password);
      assert.strictEqual(new URL(conn.uri).host, 'h:27017');
      assert.strictEqual(resolveConn({ datasources: file, db: 'other' }, {}).dbName, 'other');
    });
});

test('resolveConn with --datasources defaults the database to go-data', () => {
  withDatasourcesFile({ mongoDb: { host: 'h', port: 1 } }, file => {
    assert.deepStrictEqual(resolveConn({ datasources: file }, {}), { uri: 'mongodb://h:1/', dbName: 'go-data' });
  });
});

test('resolveConn refuses --uri together with --datasources', () => {
  withDatasourcesFile({ mongoDb: { host: 'h' } }, file => {
    assert.throws(() => resolveConn({ uri: 'mongodb://x:1/', datasources: file }, {}), /cannot be used together/);
  });
});

test('CLI subcommands read the connection from --datasources', { skip }, async () => {
  const { promisify } = require('node:util');
  const execFile = promisify(require('node:child_process').execFile);
  const script = path.join(__dirname, '../lib/db-state.js');
  const name = `${dbName}_ds`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbstate-'));
  const file = path.join(dir, 'datasources.json');
  fs.writeFileSync(file, JSON.stringify({ mongoDb: { url: baseUri, database: name } }));
  const run = async (...args) => (await execFile(process.execPath, [script, ...args, '--datasources', file])).stdout;
  try {
    assert.strictEqual(await run('has-users'), 'no\n');
    assert.strictEqual(await run('db-empty'), 'yes\n');
    assert.strictEqual(await run('migration-in-progress'), 'no\n');
    await withDb(db => db.collection('systemSettings').insertOne({ dataBackup: { location: '/old' } }), name);
    assert.strictEqual(await run('set-backup-location', '/opt/godata/backups'), 'changed /old -> /opt/godata/backups\n');
    assert.strictEqual(await run('set-backup-location', '/opt/godata/backups'), 'unchanged /opt/godata/backups\n');
    assert.strictEqual(await run('migrated-by-image', '2026.10.0', 'abc123'), 'no\n');
    assert.strictEqual(await run('set-migrated-image', '2026.10.0', 'abc123'), '');
    assert.strictEqual(await run('migrated-by-image', '2026.10.0', 'abc123'), 'yes\n');
    assert.strictEqual(await run('migrated-by-image', '2026.10.0', 'def456'), 'no\n');
    await assert.rejects(run('migrated-by-image', '2026.10.0'), /usage:/);
    await assert.rejects(run('set-migrated-image', '2026.10.0'), /usage:/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    await withDb(db => db.dropDatabase(), name);
  }
});
