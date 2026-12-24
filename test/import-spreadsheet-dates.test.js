'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const xlsx = require('xlsx');
const config = require('../server/config.json');
const languageModel = require('../components/baseModelOptions/language');

const processTimezone = process.env.TZ;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'spreadsheet-dates-'));
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));
test.afterEach(() => {
  if (processTimezone === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = processTimezone;
  }
});

// the configured timezone is read when the module is loaded
function load(timezone) {
  config.timezone = timezone;
  ['localizationHelper', 'helpers', 'importableFile'].forEach(name => {
    delete require.cache[require.resolve(`../components/${name}`)];
  });
  return {
    localizationHelper: require('../components/localizationHelper'),
    helpers: require('../components/helpers'),
    importableFile: require('../components/importableFile')
  };
}

// number stored by Excel for the date and time displayed in the cell
const toSerial = text => Date.parse(`${text.replace(' ', 'T')}Z`) / 86400000 + 25569;

// displayed in the cell => stored value for each configured timezone
const CELLS = {
  '2017-12-01 00:00:00': {
    'UTC': '2017-12-01T00:00:00.000Z',
    'America/Sao_Paulo': '2017-12-01T02:00:00.000Z',
    'Asia/Tokyo': '2017-11-30T15:00:00.000Z'
  },
  '2026-12-23 19:04:47': {
    'UTC': '2026-12-23T19:04:47.000Z',
    'America/Sao_Paulo': '2026-12-23T22:04:47.000Z',
    'Asia/Tokyo': '2026-12-23T10:04:47.000Z'
  },
  '2026-12-23 23:59:59': {
    'UTC': '2026-12-23T23:59:59.000Z',
    'America/Sao_Paulo': '2026-12-24T02:59:59.000Z',
    'Asia/Tokyo': '2026-12-23T14:59:59.000Z'
  },
  // daylight saving starts at midnight in Sao Paulo, the day begins at 01:00
  '2017-10-15 00:00:00': {
    'UTC': '2017-10-15T00:00:00.000Z',
    'America/Sao_Paulo': '2017-10-15T03:00:00.000Z',
    'Asia/Tokyo': '2017-10-14T15:00:00.000Z'
  },
  // daylight saving ends at midnight in Sao Paulo
  '2018-02-18 00:00:00': {
    'UTC': '2018-02-18T00:00:00.000Z',
    'America/Sao_Paulo': '2018-02-18T03:00:00.000Z',
    'Asia/Tokyo': '2018-02-17T15:00:00.000Z'
  },
  '1950-06-10 00:00:00': {
    'UTC': '1950-06-10T00:00:00.000Z',
    'America/Sao_Paulo': '1950-06-10T03:00:00.000Z',
    'Asia/Tokyo': '1950-06-09T14:00:00.000Z'
  },
  '1985-12-20 00:00:00': {
    'UTC': '1985-12-20T00:00:00.000Z',
    'America/Sao_Paulo': '1985-12-20T02:00:00.000Z',
    'Asia/Tokyo': '1985-12-19T15:00:00.000Z'
  }
};
const TIMEZONES = ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'];

TIMEZONES.forEach(timezone => {
  test(`a date number keeps the displayed date and time in ${timezone}`, () => {
    const { localizationHelper } = load(timezone);
    Object.keys(CELLS).forEach(text => {
      const stored = localizationHelper.excelDateToJSDate(toSerial(text));
      assert.equal(stored, CELLS[text][timezone], text);
      assert.equal(stored, localizationHelper.toMoment(text).toISOString(), `${text} as text`);
    });
  });
});

// uploads a spreadsheet and returns the dates as they are stored by the import
async function importDates(t, timezone, bookType) {
  const { helpers, importableFile } = load(timezone);
  t.mock.method(languageModel.helpers, 'getLanguageDictionary', async () => ({}));

  const texts = Object.keys(CELLS);
  const sheet = xlsx.utils.aoa_to_sheet([['date'], ...texts.map(text => [{ t: 'n', v: toSerial(text), z: 'dd/mm/yyyy' }])]);
  const workbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(workbook, sheet, 'Data');
  const filePath = path.join(folder, `dates.${bookType}`);
  xlsx.writeFile(workbook, filePath, { bookType });

  const { id } = await importableFile.upload({ name: `dates.${bookType}`, path: filePath }, null, {}, null, { associatedModels: {} });
  const uploadedPath = path.join(os.tmpdir(), id);
  const rows = JSON.parse(fs.readFileSync(uploadedPath, 'utf8'));
  fs.rmSync(uploadedPath);
  fs.rmSync(`${uploadedPath}${importableFile.metadataFileSuffix}`);

  helpers.convertPropertiesNoModelByType(['date'], rows, helpers.DATA_TYPE.DATE);
  return Object.fromEntries(rows.map((row, index) => [texts[index], row.date]));
}

TIMEZONES.forEach(timezone => {
  ['UTC', 'America/Sao_Paulo'].forEach(systemTimezone => {
    ['xlsx', 'xls', 'ods'].forEach(bookType => {
      test(`${bookType} date cells keep the displayed date and time in ${timezone} with the system in ${systemTimezone}`, async t => {
        process.env.TZ = systemTimezone;
        const stored = await importDates(t, timezone, bookType);
        assert.deepEqual(stored, Object.fromEntries(Object.keys(CELLS).map(text => [text, CELLS[text][timezone]])));
      });
    });
  });
});
