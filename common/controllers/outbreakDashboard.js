'use strict';

/**
 * Note: It is not exposed as an actual controller
 * It extends the Outbreak controller with the questionnaire dashboard of the outbreak
 */

const app = require('../../server/server');
const outbreakDashboard = require('../../components/outbreakDashboard');

module.exports = function (Outbreak) {
  /**
   * Dashboard of the outbreak (the most recent one, if somehow there are more)
   */
  const findDashboard = (outbreakId) => {
    return app.models.outbreakDashboard
      .findOne({
        where: {
          outbreakId
        },
        order: 'updatedAt DESC'
      });
  };

  /**
   * Dashboard of the outbreak; an empty dashboard when it wasn't created yet
   * @param options
   * @param callback
   */
  Outbreak.prototype.getQuestionnaireDashboard = function (options, callback) {
    findDashboard(this.id)
      .then((dashboard) => {
        callback(null, dashboard ? dashboard.toJSON() : {
          outbreakId: this.id,
          charts: []
        });
      })
      .catch(callback);
  };

  /**
   * Save the charts of the dashboard of the outbreak
   * @param data {charts}
   * @param options
   * @param callback
   */
  Outbreak.prototype.updateQuestionnaireDashboard = function (data, options, callback) {
    let charts;
    try {
      charts = outbreakDashboard.sanitizeCharts(this, data && data.charts);
    } catch (err) {
      return callback(err);
    }

    findDashboard(this.id)
      .then((dashboard) => {
        if (dashboard) {
          return dashboard.updateAttributes({
            charts
          }, options);
        }
        return app.models.outbreakDashboard.create({
          outbreakId: this.id,
          charts
        }, options);
      })
      .then((dashboard) => {
        callback(null, dashboard.toJSON());
      })
      .catch(callback);
  };

  /**
   * Questionnaires (& fields) of the outbreak that can be shown in the dashboard, with a suggestion for each variable
   * @param counts false: without the counts of the answers (faster; the page doesn't need them, the builder does)
   * @param options
   * @param callback
   */
  Outbreak.prototype.getQuestionnaireDashboardVariables = function (counts, options, callback) {
    outbreakDashboard
      .getVariables(this, options, counts !== false)
      .then((result) => callback(null, result))
      .catch(callback);
  };

  /**
   * Statistics of the answers of a variable
   * (GET: it only reads, so it also works for outbreaks that aren't the active one of the user)
   * @param source Questionnaire / fields
   * @param variable Variable of the question / field
   * @param scale Kind of variable
   * @param filters {dateFrom, dateTo, classifications, locationIds}
   * @param cross 2nd variable crossed with the 1st one {source, variable, scale} (optional)
   * @param options
   * @param callback
   */
  Outbreak.prototype.getQuestionnaireDashboardStatistics = function (source, variable, scale, filters, cross, options, callback) {
    outbreakDashboard
      .getStatistics(this, {
        source,
        variable,
        scale,
        filters,
        cross
      }, options)
      .then((result) => callback(null, result))
      .catch(callback);
  };
};
