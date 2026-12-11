'use strict';

const app = require('../../server/server');

module.exports = function (ImportTreatmentTemplate) {
  // set flag to get controller
  ImportTreatmentTemplate.hasController = true;

  // initialize model helpers
  ImportTreatmentTemplate.helpers = {};

  /**
   * Filter out records that you don't have access to
   * @param userId Authenticated User
   * @param filter Filter
   * @returns {*}
   */
  ImportTreatmentTemplate.helpers.retrieveOnlyAllowedRecords = (userId, filter) => {
    // filter out records that you don't have access to
    return app.utils.remote
      .mergeFilters({
        where: {
          or: [{
            userId: userId
          }, {
            isPublic: true
          }]
        }
      }, filter);
  };

  /**
   * Check if an import treatment template record is read-only
   * @param userId Authenticated User
   * @param importTreatmentTemplateModel Record to be checked if read-only
   * @returns {boolean} true if readonly, False otherwise
   */
  ImportTreatmentTemplate.helpers.isReadOnly = (userId, importTreatmentTemplateModel) => {
    return importTreatmentTemplateModel.userId !== userId;
  };

  /**
   * Attach custom properties on a model that we don't want to save in the database before sending data back to client
   * @param userId Authenticated User
   * @param importTreatmentTemplateModel Record to be checked if read-only
   */
  ImportTreatmentTemplate.helpers.attachCustomProperties = (userId, importTreatmentTemplateModel) => {
    // readonly ?
    importTreatmentTemplateModel.readOnly = ImportTreatmentTemplate.helpers.isReadOnly(userId, importTreatmentTemplateModel);
  };
};
