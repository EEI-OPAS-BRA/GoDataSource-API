'use strict';

const app = require('../../server/server');
const _ = require('lodash');

module.exports = function (ImportTreatmentTemplate) {

  // disable unneeded methods
  app.utils.remote.disableRemoteMethods(ImportTreatmentTemplate, [
    'prototype.__get__owner'
  ]);

  /**
   * Set user ( owner ) ID
   */
  ImportTreatmentTemplate.beforeRemote('create', function (context, modelInstance, next) {
    // set owner
    context.args.data.userId = context.req.authData.user.id;

    // finished - continue with creation process
    next();
  });

  /**
   * Retrieve only records that belong to the current user or they are public
   */
  ImportTreatmentTemplate.beforeRemote('find', function (context, modelInstance, next) {
    // filter out records that you don't have access to
    if (
      context.req.authData.user.permissionsList.indexOf('system_settings_modify_saved_import') < 0 &&
      context.req.authData.user.permissionsList.indexOf(app.models.role.permissionGroupMap['system_settings_modify_saved_import'].groupAllId) < 0
    ) {
      context.args.filter = ImportTreatmentTemplate.helpers.retrieveOnlyAllowedRecords(
        context.req.authData.user.id,
        context.args.filter
      );
    }

    // finished - continue
    next();
  });

  /**
   * Count only records that belong to the current user or they are public
   */
  ImportTreatmentTemplate.beforeRemote('count', function (context, modelInstance, next) {
    // filter out records that you don't have access to
    if (
      context.req.authData.user.permissionsList.indexOf('system_settings_modify_saved_import') < 0 &&
      context.req.authData.user.permissionsList.indexOf(app.models.role.permissionGroupMap['system_settings_modify_saved_import'].groupAllId) < 0
    ) {
      context.args.where = ImportTreatmentTemplate.helpers.retrieveOnlyAllowedRecords(
        context.req.authData.user.id,
        {where: _.get(context, 'args.where', {})}
      ).where;
    }

    // finished - continue
    next();
  });

  /**
   * Go through all records and attach the custom properties
   */
  ImportTreatmentTemplate.afterRemote('find', function (context, modelInstances, next) {
    // go through all records and attach the custom properties
    modelInstances.forEach((importTreatmentTemplateModel) => {
      ImportTreatmentTemplate.helpers.attachCustomProperties(
        context.req.authData.user.id,
        importTreatmentTemplateModel
      );
    });

    // finished - continue
    next();
  });

  /**
   * Attach the custom properties
   */
  ImportTreatmentTemplate.afterRemote('findById', function (context, modelInstance, next) {
    // attach the custom properties
    ImportTreatmentTemplate.helpers.attachCustomProperties(
      context.req.authData.user.id,
      modelInstance
    );

    // finished - continue
    next();
  });

  /**
   * Attach the custom properties
   */
  ImportTreatmentTemplate.afterRemote('create', function (context, modelInstance, next) {
    // attach the custom properties
    ImportTreatmentTemplate.helpers.attachCustomProperties(
      context.req.authData.user.id,
      modelInstance
    );

    // finished - continue
    next();
  });

  /**
   * Attach the custom properties
   */
  ImportTreatmentTemplate.afterRemote('prototype.patchAttributes', function (context, modelInstance, next) {
    // attach the custom properties
    ImportTreatmentTemplate.helpers.attachCustomProperties(
      context.req.authData.user.id,
      modelInstance
    );

    // finished - continue
    next();
  });

  /**
   * Make sure we are authorized to change data for this record
   */
  ImportTreatmentTemplate.beforeRemote('prototype.patchAttributes', function (context, modelInstance, next) {
    // are we allowed to change this one ?
    if (
      ImportTreatmentTemplate.helpers.isReadOnly(context.req.authData.user.id, context.instance) &&
      context.req.authData.user.permissionsList.indexOf('system_settings_modify_saved_import') < 0 &&
      context.req.authData.user.permissionsList.indexOf(app.models.role.permissionGroupMap['system_settings_modify_saved_import'].groupAllId) < 0
    ) {
      // throw error
      next(app.utils.apiError.getError('ACCESS_DENIED', {
        accessErrors: 'Client is not allowed to change this record'
      }, 403));
    } else {
      // finished - continue
      next();
    }
  });

  /**
   * Make sure we are authorized to change data for this record
   */
  ImportTreatmentTemplate.beforeRemote('deleteById', function (context, modelInstance, next) {
    // retrieve record that we wan't to delete
    ImportTreatmentTemplate
      .findById(context.args.id)
      .then((importTreatmentTemplate) => {
        // are we allowed to delete this one ?
        if (
          ImportTreatmentTemplate.helpers.isReadOnly(context.req.authData.user.id, importTreatmentTemplate) &&
          context.req.authData.user.permissionsList.indexOf('system_settings_delete_saved_import') < 0 &&
          context.req.authData.user.permissionsList.indexOf(app.models.role.permissionGroupMap['system_settings_delete_saved_import'].groupAllId) < 0
        ) {
          // throw error
          next(app.utils.apiError.getError('ACCESS_DENIED', {
            accessErrors: 'Client is not allowed to delete this record'
          }, 403));
        } else {
          // finished - continue
          next();
        }
      });
  });
};
