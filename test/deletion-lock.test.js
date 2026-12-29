'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DataSource } = require('loopback-datasource-juggler');
const deletionLock = require('../components/deletionLock');
const dbSync = require('../components/dbSync');

const CURRENT = 'LNG_REFERENCE_DATA_CATEGORY_ADDRESS_TYPE_USUAL_PLACE_OF_RESIDENCE';
const PREVIOUS = 'LNG_REFERENCE_DATA_CATEGORY_ADDRESS_TYPE_PREVIOUS_USUAL_PLACE_OF_RESIDENCE';
const ALL_ON = { preventAddressDeletion: true, preventVaccineDocumentDeletion: true };
const BEFORE = '2026-12-01T10:00:00.000Z';
const AFTER = '2026-12-02T10:00:00.000Z';

const cpf = { type: 'CPF', number: '111' };
const rg = { type: 'RG', number: '222' };
const dose1 = { vaccine: 'MMR', date: '2026-01-10T00:00:00.000Z', status: 'DONE' };
const dose2 = { vaccine: 'MMR', date: '2026-03-15T00:00:00.000Z', status: 'DONE' };
const home = { typeId: CURRENT, locationId: 'niteroi', city: 'Niteroi' };
const oldHome = { typeId: PREVIOUS, locationId: 'angra', date: '2020-01-10T00:00:00.000Z' };

// case stored in memory, with the same check as the real person model
async function setup(outbreak = ALL_ON) {
  const Case = new DataSource('memory').define('case', {
    id: { type: 'string', id: true, generated: false },
    outbreakId: 'string',
    firstName: 'string',
    deleted: 'boolean',
    updatedAt: 'date',
    documents: ['object'],
    vaccinesReceived: ['object'],
    addresses: ['object']
  });
  Case.observe('before save', context => deletionLock.checkUpdate(context, async () => outbreak));
  const record = await Case.create({
    id: 'a',
    outbreakId: 'outbreak-1',
    updatedAt: BEFORE,
    documents: [cpf, rg],
    vaccinesReceived: [dose1, dose2],
    addresses: [home, oldHome]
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
    update: (data, options = {}) => record.updateAttributes(data, options),
    importRow: data => dbSync.syncRecord(app, { debug: () => {} }, Case, Object.assign({
      id: 'a',
      updatedAt: AFTER
    }, data), { _sync: false, platform: 'IMPORT' }),
    saved: async () => JSON.parse(JSON.stringify(await Case.findById('a')))
  };
}

const refusals = [
  ['a document', { documents: [cpf] }, 'DOCUMENT_DELETION_NOT_ALLOWED'],
  ['all the documents', { documents: [] }, 'DOCUMENT_DELETION_NOT_ALLOWED'],
  ['the documents with null', { documents: null }, 'DOCUMENT_DELETION_NOT_ALLOWED'],
  ['a vaccine', { vaccinesReceived: [dose2] }, 'VACCINE_DELETION_NOT_ALLOWED'],
  ['an address', { addresses: [home] }, 'ADDRESS_DELETION_NOT_ALLOWED'],
  ['a document replaced by an empty one', { documents: [cpf, {}] }, 'DOCUMENT_DELETION_NOT_ALLOWED'],
  ['the number of a document', { documents: [cpf, { type: 'RG', number: ' ' }] }, 'DOCUMENT_DELETION_NOT_ALLOWED'],
  ['the name of a vaccine', { vaccinesReceived: [dose1, { date: dose2.date, status: 'DONE' }] }, 'VACCINE_DELETION_NOT_ALLOWED'],
  ['the fields of an address', { addresses: [home, { typeId: PREVIOUS, date: oldHome.date, geoLocation: { lat: null, lng: null } }] }, 'ADDRESS_DELETION_NOT_ALLOWED']
];
[
  { 'documents.0.number': '' },
  { $set: { documents: [] } },
  { $set: { 'documents.0': null } },
  { $unset: { documents: 1 } },
  { $pull: { documents: { number: '111' } } },
  { $rename: { firstName: 'documents' } }
].forEach(data => {
  test(`refuses to change a list with ${JSON.stringify(data)}`, async () => {
    const { update, importRow, saved } = await setup();
    const before = await saved();
    await assert.rejects(update(data), { code: 'DOCUMENT_DELETION_NOT_ALLOWED' });
    await assert.rejects(importRow(data), { code: 'DOCUMENT_DELETION_NOT_ALLOWED' });
    assert.deepEqual(await saved(), before);
  });
});

refusals.forEach(([name, data, code]) => {
  test(`refuses to delete ${name}`, async () => {
    const { update, saved } = await setup();
    const before = await saved();
    await assert.rejects(update(Object.assign({ firstName: 'changed' }, data)), { code, statusCode: 422 });
    assert.deepEqual(await saved(), before);
  });

  test(`allows to delete ${name} when the options are off or missing`, async () => {
    for (const outbreak of [{ preventAddressDeletion: false, preventVaccineDocumentDeletion: false }, {}, null]) {
      const { update, saved } = await setup(outbreak);
      await update(Object.assign({ firstName: 'changed' }, data));
      assert.equal((await saved()).firstName, 'changed');
    }
  });
});

test('each option protects only its lists', async () => {
  const addressOnly = await setup({ preventAddressDeletion: true });
  await addressOnly.update({ documents: [], vaccinesReceived: [] });
  await assert.rejects(addressOnly.update({ addresses: [home] }), { code: 'ADDRESS_DELETION_NOT_ALLOWED' });

  const vaccineDocumentOnly = await setup({ preventVaccineDocumentDeletion: true });
  await vaccineDocumentOnly.update({ addresses: [home] });
  await assert.rejects(vaccineDocumentOnly.update({ documents: [] }), { code: 'DOCUMENT_DELETION_NOT_ALLOWED' });
});

test('refuses to delete or to clear an address that has only the health unit', async () => {
  const unitOnly = { typeId: PREVIOUS, healthUnitCnes: '0012505' };
  const { update, saved } = await setup();
  await update({ addresses: [home, oldHome, unitOnly] });
  for (const addresses of [[home, oldHome], [home, oldHome, { typeId: PREVIOUS, healthUnitCnes: null }]]) {
    await assert.rejects(update({ addresses }), { code: 'ADDRESS_DELETION_NOT_ALLOWED' });
  }
  assert.equal((await saved()).addresses.length, 3);
});

test('allows to add, to edit and to save without the lists', async () => {
  const { update, saved } = await setup();
  await update({ firstName: 'Ana' });
  await update({
    documents: [cpf, { type: 'RG', number: '333' }, { type: 'CNS', number: '444' }],
    vaccinesReceived: [dose1, Object.assign({}, dose2, { date: null, status: null })],
    addresses: [Object.assign({}, home, { city: 'Rio' }), oldHome]
  });
  const record = await saved();
  assert.equal(record.firstName, 'Ana');
  assert.deepEqual(record.documents.map(item => item.number), ['111', '333', '444']);
  assert.equal(record.addresses[0].city, 'Rio');
});

test('allows to create, to sync, to delete and to restore a record', async () => {
  const { Case, update, saved } = await setup();
  await Case.create({ id: 'b', outbreakId: 'outbreak-1', documents: [] });
  await update({ documents: [cpf] }, { _sync: true });
  assert.equal((await saved()).documents.length, 1);
  // the case ID is archived as a document when the record is deleted
  await update({ deleted: true, documents: [cpf, { type: 'ARCHIVED_ID', number: 'CASE-1' }] });
  await update({ deleted: false });
  assert.equal((await saved()).documents.length, 2);
});

test('an import keeps the saved items that are blank or missing in the file', async () => {
  const { importRow, saved } = await setup();
  const before = await saved();
  const result = await importRow({ firstName: 'Ana', documents: [], vaccinesReceived: [dose2], addresses: [] });
  assert.equal(result.flag, dbSync.syncRecordFlags.UPDATED);
  const record = await saved();
  assert.equal(record.firstName, 'Ana');
  assert.deepEqual(record.documents, before.documents);
  assert.deepEqual(record.vaccinesReceived, before.vaccinesReceived);
  assert.deepEqual(record.addresses, before.addresses);
});

test('an import adds the new items and updates the existing ones', async () => {
  const { importRow, saved } = await setup();
  await importRow({
    documents: [{ type: 'CNS', number: '444' }, { type: 'CPF', number: '999' }],
    vaccinesReceived: [Object.assign({}, dose2, { status: 'PLANNED' }), { vaccine: 'YF', date: dose1.date }],
    addresses: [{ typeId: CURRENT, locationId: 'rio' }]
  });
  const record = await saved();
  assert.deepEqual(record.documents.map(item => item.number), ['111', '222', '444', '999']);
  assert.deepEqual(record.vaccinesReceived.map(item => [item.vaccine, item.status]), [['MMR', 'DONE'], ['MMR', 'PLANNED'], ['YF', undefined]]);
  // the current address is updated, since there can be only one
  assert.deepEqual(record.addresses.map(item => item.locationId), ['rio', 'angra']);
});

test('an import fills in the missing fields without clearing the others', async () => {
  const { update, importRow, saved } = await setup();
  await update({ vaccinesReceived: [{ vaccine: 'YF', status: 'DONE' }, dose1, dose2] });
  await importRow({ vaccinesReceived: [{ vaccine: 'YF', date: dose1.date, status: '' }], documents: [{ type: 'CPF' }] });
  const record = await saved();
  assert.deepEqual(record.vaccinesReceived[0], { vaccine: 'YF', status: 'DONE', date: dose1.date });
  assert.equal(record.vaccinesReceived.length, 3);
  assert.deepEqual(record.documents, [cpf, rg]);
});

test('an import replaces the lists when the options are off', async () => {
  const { importRow, saved } = await setup({});
  await importRow({ documents: [], vaccinesReceived: [dose2] });
  const record = await saved();
  assert.deepEqual(record.documents, []);
  assert.equal(record.vaccinesReceived.length, 1);
});

test('a merge must keep the items of all the records', () => {
  const people = [
    { documents: [cpf, rg], vaccinesReceived: [dose1], addresses: [home] },
    { documents: [{ type: 'CPF', number: '111 ' }], vaccinesReceived: [dose2], addresses: [Object.assign({}, home, { locationId: 'rio' })] }
  ];
  const result = {
    documents: [cpf, rg],
    vaccinesReceived: [dose1, dose2],
    addresses: [home, { typeId: PREVIOUS, date: BEFORE, locationId: 'rio' }]
  };
  assert.equal(deletionLock.getMergeError(ALL_ON, people, result), undefined);
  assert.equal(deletionLock.getMergeError(ALL_ON, people, Object.assign({}, result, { documents: [cpf] })).code, 'DOCUMENT_DELETION_NOT_ALLOWED');
  assert.equal(deletionLock.getMergeError(ALL_ON, people, Object.assign({}, result, { vaccinesReceived: undefined })).code, 'VACCINE_DELETION_NOT_ALLOWED');
  assert.equal(deletionLock.getMergeError(ALL_ON, people, Object.assign({}, result, { addresses: [home] })).code, 'ADDRESS_DELETION_NOT_ALLOWED');
  assert.equal(deletionLock.getMergeError({}, people, {}), undefined);
});
