'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DataSource } = require('loopback-datasource-juggler');

// the lookup by case ID depends on this setting, which is read when dbSync is loaded
const config = require('../server/config.json');
config.alternateUniqueIdentifierQueryOnImport = { case: true };
const dbSync = require('../components/dbSync');

const OUTBREAK_ID = 'outbreak-1';
const BEFORE = '2026-12-01T10:00:00.000Z';
const AFTER = '2026-12-02T10:00:00.000Z';
const logger = { debug: () => {} };

// case model stored in memory, with the same lookup query and visual ID validation as the real person model
async function setup(existingCases) {
  const dataSource = new DataSource('memory');
  const Case = dataSource.define('case', {
    id: { type: 'string', id: true, generated: false, defaultFn: 'uuidv4' },
    outbreakId: 'string',
    visualId: 'string',
    classification: 'string',
    updatedAt: 'date'
  });
  Case.getAlternateUniqueIdentifierQueryForSync = record => record.visualId ?
    { outbreakId: record.outbreakId, visualId: record.visualId } :
    null;
  await Case.create(existingCases.map(item => Object.assign({
    outbreakId: OUTBREAK_ID,
    classification: 'suspect',
    updatedAt: BEFORE
  }, item)));
  Case.observe('before save', async context => {
    // as in the real model, a sync doesn't validate the visual ID
    if (context.isNewInstance && !context.options._sync && await Case.findOne({ where: { outbreakId: context.instance.outbreakId, visualId: context.instance.visualId } })) {
      throw Object.assign(new Error('duplicate'), { code: 'DUPLICATE_VISUAL_ID' });
    }
  });

  const app = {
    models: {
      case: Case,
      contact: { modelName: 'contact' },
      contactOfContact: { modelName: 'contactOfContact' },
      person: { rawFind: async () => [], typeToModelMap: {} }
    }
  };
  return {
    Case,
    sync: (record, options = { _sync: false }) => dbSync.syncRecord(app, logger, Case, Object.assign({
      outbreakId: OUTBREAK_ID,
      classification: 'confirmed',
      updatedAt: AFTER
    }, record), options)
  };
}

test('updates the existing case that has the same case ID', async () => {
  const { Case, sync } = await setup([{ id: 'a', visualId: '1001' }]);
  const result = await sync({ visualId: '1001' });
  assert.equal(result.flag, dbSync.syncRecordFlags.UPDATED);
  assert.equal(await Case.count(), 1);
  assert.equal((await Case.findById('a')).classification, 'confirmed');
});

test('updates the existing case when the file also has an id that does not exist here', async () => {
  const { Case, sync } = await setup([{ id: 'a', visualId: '1001' }]);
  const result = await sync({ id: 'external-1', visualId: '1001' });
  assert.equal(result.flag, dbSync.syncRecordFlags.UPDATED);
  assert.equal(await Case.count(), 1);
  assert.equal((await Case.findById('a')).classification, 'confirmed');
});

test('an id that exists has priority over the case ID', async () => {
  const { Case, sync } = await setup([{ id: 'a', visualId: '1001' }, { id: 'b', visualId: '1002' }]);
  await sync({ id: 'b', visualId: '1002' });
  assert.equal((await Case.findById('a')).classification, 'suspect');
  assert.equal((await Case.findById('b')).classification, 'confirmed');
});

test('creates the cases that do not exist, with or without an id', async () => {
  const { Case, sync } = await setup([{ id: 'a', visualId: '1001' }]);
  assert.equal((await sync({ visualId: '1002' })).flag, dbSync.syncRecordFlags.CREATED);
  assert.equal((await sync({ id: 'external-3', visualId: '1003' })).flag, dbSync.syncRecordFlags.CREATED);
  assert.equal(await Case.count(), 3);
  assert.equal((await Case.findById('external-3')).visualId, '1003');
});

test('keeps the existing case when the file is not newer', async () => {
  const { Case, sync } = await setup([{ id: 'a', visualId: '1001' }]);
  const result = await sync({ id: 'external-1', visualId: '1001', updatedAt: BEFORE });
  assert.equal(result.flag, dbSync.syncRecordFlags.UNTOUCHED);
  assert.equal((await Case.findById('a')).classification, 'suspect');
});

test('rejects a case ID that belongs to more than one existing case', async () => {
  const { Case, sync } = await setup([{ id: 'a', visualId: '1001' }, { id: 'b', visualId: '1001' }]);
  for (const record of [{ visualId: '1001' }, { id: 'external-1', visualId: '1001' }]) {
    await assert.rejects(sync(record), { code: 'DUPLICATE_ALTERNATE_UNIQUE_IDENTIFIER' });
  }
  assert.equal(await Case.count({ classification: 'suspect' }), 2);
});

test('a case ID repeated in the file does not create a second case', async () => {
  const { Case, sync } = await setup([]);
  await sync({ id: 'external-1', visualId: '1001', updatedAt: BEFORE });
  const result = await sync({ id: 'external-2', visualId: '1001' });
  assert.equal(result.flag, dbSync.syncRecordFlags.UPDATED);
  assert.equal(await Case.count(), 1);
});

test('does not match by case ID the records synced from another instance', async () => {
  const { Case, sync } = await setup([{ id: 'a', visualId: '1001' }]);
  const result = await sync({ id: 'external-1', visualId: '1001' }, { _sync: true });
  assert.equal(result.flag, dbSync.syncRecordFlags.CREATED);
  assert.equal((await Case.findById('a')).classification, 'suspect');
});
