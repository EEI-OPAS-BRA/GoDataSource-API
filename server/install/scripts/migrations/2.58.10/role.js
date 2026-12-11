'use strict';

const MongoDBHelper = require('../../../../../components/mongoDBHelper');

/**
 * Questionnaire dashboard of the outbreak
 * - roles that see a dashlet of the dashboard also see the questionnaire dashboard
 * - roles that also modify outbreaks can create / change the questionnaire dashboard
 */
const addQuestionnaireDashboardPermissions = (callback) => {
  MongoDBHelper
    .getMongoDBConnection()
    .then((dbConn) => {
      const roleCollection = dbConn.collection('role');
      return roleCollection
        .find({
          deleted: {
            $ne: true
          },
          permissionIds: /^dashboard_(view_|all$)/
        }, {
          projection: {
            _id: 1,
            permissionIds: 1
          }
        })
        .toArray()
        .then((roles) => {
          let updated = 0;
          return Promise.all(roles.map((role) => {
            const permissionIds = role.permissionIds || [];

            // "all" already gives both
            if (permissionIds.indexOf('dashboard_all') > -1) {
              return Promise.resolve();
            }

            const add = [];
            if (permissionIds.indexOf('dashboard_view_questionnaire_dashboard') < 0) {
              add.push('dashboard_view_questionnaire_dashboard');
            }
            if (
              permissionIds.indexOf('dashboard_modify_questionnaire_dashboard') < 0 && (
                permissionIds.indexOf('outbreak_modify') > -1 ||
                permissionIds.indexOf('outbreak_all') > -1
              )
            ) {
              add.push('dashboard_modify_questionnaire_dashboard');
            }
            if (!add.length) {
              return Promise.resolve();
            }

            updated++;
            return roleCollection.updateOne({
              _id: role._id
            }, {
              $set: {
                permissionIds: permissionIds.concat(add)
              }
            });
          }))
            .then(() => {
              console.log(`Questionnaire dashboard permissions added to ${updated} role(s)`);
            });
        });
    })
    .then(() => callback())
    .catch(callback);
};

module.exports = {
  addQuestionnaireDashboardPermissions
};
