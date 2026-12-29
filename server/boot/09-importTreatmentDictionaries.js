'use strict';

// Loads the system dictionaries used by the import treatments ( lookup rules )
// - each file in server/install/scripts/importTreatmentDictionaries is inserted only if a dictionary with the same code doesn't exist yet
// - existing dictionaries are never changed / duplicated
const fs = require('fs');
const path = require('path');
const uuid = require('uuid').v4;

const DICTIONARIES_DIR = path.resolve(__dirname, '../install/scripts/importTreatmentDictionaries');
const COLLECTION = 'importTreatmentDictionary';

module.exports = function (app) {
  const ds = app.dataSources.mongoDb;

  const seed = () => {
    let files;
    try {
      files = fs.readdirSync(DICTIONARIES_DIR).filter((file) => file.toLowerCase().endsWith('.json'));
    } catch (err) {
      app.logger.error(`[ImportTreatmentDictionaries] Failed to read dictionaries folder: ${err.message}`);
      return;
    }

    const collection = ds.connector.collection(COLLECTION);
    collection.createIndex({
      code: 1
    }, {
      name: 'code_unique_active',
      unique: true,
      partialFilterExpression: {
        deleted: false
      }
    })
      .then(() => files.reduce((promise, file) => promise.then(() => {
        let dictionary;
        try {
          dictionary = JSON.parse(fs.readFileSync(path.join(DICTIONARIES_DIR, file), 'utf8'));
        } catch (err) {
          app.logger.error(`[ImportTreatmentDictionaries] Invalid dictionary file '${file}': ${err.message}`);
          return;
        }
        if (
          !dictionary.code ||
        !Array.isArray(dictionary.columns) ||
        !Array.isArray(dictionary.rows)
        ) {
          app.logger.error(`[ImportTreatmentDictionaries] Dictionary file '${file}' must have code, columns and rows`);
          return;
        }

        // upsert + unique index: several API workers start at the same time and must not duplicate the dictionary
        const now = new Date();
        return collection
          .updateOne({
            code: dictionary.code,
            deleted: false
          }, {
            $setOnInsert: {
              _id: uuid(),
              code: dictionary.code,
              name: dictionary.name || dictionary.code,
              columns: dictionary.columns,
              rows: dictionary.rows,
              createdAt: now,
              createdBy: 'system',
              updatedAt: now,
              updatedBy: 'system',
              dbUpdatedAt: now,
              createdOn: 'API',
              deleted: false
            }
          }, {
            upsert: true
          })
          .then((result) => {
            if (result && result.upsertedCount) {
              app.logger.info(`[ImportTreatmentDictionaries] Dictionary '${dictionary.code}' inserted ( ${dictionary.rows.length} rows )`);
            }
          })
          .catch((err) => {
          // another worker inserted it first
            if (err && err.code === 11000) {
              return;
            }
            throw err;
          });
      }), Promise.resolve()))
      .catch((err) => {
        app.logger.error(`[ImportTreatmentDictionaries] Failed to load dictionaries: ${err.message}`);
      });
  };

  if (ds.connected) {
    seed();
  } else {
    ds.once('connected', seed);
  }
};
