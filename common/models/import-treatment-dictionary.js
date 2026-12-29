'use strict';

module.exports = function (ImportTreatmentDictionary) {
  // system dictionaries are loaded on startup ( server/boot/09-importTreatmentDictionaries.js ) and are read-only
  ImportTreatmentDictionary.helpers = {};
};
