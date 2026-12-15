'use strict';

module.exports = function (OutbreakDashboard) {
  // the dashboard is handled by the outbreak (outbreakDashboard controller of the outbreak), it has no controller of its own
  OutbreakDashboard.hasController = false;
};
