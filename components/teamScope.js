'use strict';

const _ = require('lodash');
const apiError = require('./apiError');

const deny = () => apiError.getError('ACCESS_DENIED', {
  accessErrors: 'User is not allowed to access this record'
}, 403);

const hasMember = (team, userId) => (team.userIds || []).includes(userId);

/**
 * Teams and users that a geographically restricted user can reach
 * The restriction comes from the active outbreak, since teams and users don't belong to an outbreak
 * @param app
 * @param user Logged in user
 * @return {Promise<Object|null>} null if there is no restriction to apply
 */
const getScope = async function (app, user) {
  if (!user || !user.activeOutbreakId) {
    return null;
  }

  const outbreak = await app.models.outbreak.findOne({
    where: {
      id: user.activeOutbreakId
    },
    fields: {
      id: true,
      applyGeographicRestrictions: true
    }
  });
  if (!outbreak) {
    return null;
  }

  const locationIds = await app.models.user.helpers.getUserAllowedLocationsIds({
    req: {
      authData: {
        user
      }
    },
    instance: outbreak
  });
  if (!locationIds) {
    return null;
  }

  const teams = await app.models.team.rawFind({}, {
    projection: {
      userIds: 1,
      locationIds: 1
    }
  });
  const area = new Set(locationIds);
  // a team without locations gives access to everything, so it is never inside the area
  const isInsideArea = (ids) => !!(ids && ids.length) && ids.every((id) => area.has(id));
  const visibleTeams = teams.filter((team) => hasMember(team, user.id) || isInsideArea(team.locationIds));

  return {
    isInsideArea,
    ownTeamIds: teams.filter((team) => hasMember(team, user.id)).map((team) => team.id),
    where: {
      team: {
        id: {
          inq: visibleTeams.map((team) => team.id)
        }
      },
      user: {
        or: [{
          id: {
            inq: _.uniq([user.id, ..._.flatMap(visibleTeams, (team) => team.userIds || [])])
          }
        }, {
          // users created by the current user are visible until they are added to a team
          and: [{
            createdBy: user.id
          }, {
            id: {
              nin: _.uniq(_.flatMap(teams, (team) => team.userIds || []))
            }
          }]
        }]
      }
    }
  };
};

/**
 * Check if all records can be reached
 */
const areVisible = async function (app, scope, modelName, ids) {
  const count = await app.models[modelName].count({
    and: [{
      id: {
        inq: ids
      }
    }, scope.where[modelName]]
  });
  return count === ids.length;
};

/**
 * Limit a remote list, count or export to the records that can be reached
 * The restriction is added next to the received conditions because some flags are read from the first level of "where"
 */
const restrictQuery = async function (app, context, modelName) {
  const scope = await getScope(app, _.get(context, 'req.authData.user'));
  if (!scope) {
    return;
  }

  let container = context.args;
  if (context.method.name !== 'count') {
    container.filter = container.filter || {};
    container = container.filter;
  }
  container.where = container.where || {};
  container.where.and = [].concat(container.where.and || [], scope.where[modelName]);
};

/**
 * Refuse a remote request on a record that can't be reached
 */
const checkRecord = async function (app, context, modelName) {
  const scope = await getScope(app, _.get(context, 'req.authData.user'));
  if (scope && !await areVisible(app, scope, modelName, [context.args.id])) {
    throw deny();
  }
};

/**
 * Restriction that applies to a save started by a user; syncs and system updates are not restricted
 */
const getSaveScope = async function (app, context) {
  const options = context.options || {};
  const user = options._sync ? undefined : _.get(options, 'remotingContext.req.authData.user');
  const scope = await getScope(app, user);
  return scope && Object.assign(scope, {
    user,
    current: context.isNewInstance ? null : context.currentInstance || context.instance
  });
};

/**
 * Validate a team create, update, delete or import
 */
const checkTeamSave = async function (app, context) {
  const scope = await getSaveScope(app, context);
  if (!scope) {
    return;
  }

  const { current, user } = scope;
  const data = context.data || context.instance.toObject();
  if (
    (current && !await areVisible(app, scope, 'team', [current.id])) ||
    // dotted keys would change the lists without being validated
    Object.keys(data).some((key) => /^(userIds|locationIds)\./.test(key))
  ) {
    throw deny();
  }

  if ((!current || _.has(data, 'locationIds')) && !scope.isInsideArea(data.locationIds)) {
    throw apiError.getError('TEAM_LOCATIONS_OUTSIDE_USER_AREA', {});
  }

  // without a team the user would have access to everything
  if (
    current &&
    hasMember(current, user.id) &&
    (data.deleted || (_.has(data, 'userIds') && !hasMember(data, user.id))) &&
    !scope.ownTeamIds.some((id) => id !== current.id)
  ) {
    throw apiError.getError('TEAM_LAST_OF_CURRENT_USER', {});
  }

  const newUserIds = _.difference(_.uniq(data.userIds || []), (current && current.userIds) || []);
  if (newUserIds.length && !await areVisible(app, scope, 'user', newUserIds)) {
    throw apiError.getError('TEAM_USERS_OUTSIDE_USER_AREA', {});
  }
};

/**
 * Validate a user update, delete or import
 */
const checkUserSave = async function (app, context) {
  const scope = await getSaveScope(app, context);
  if (scope && scope.current && !await areVisible(app, scope, 'user', [scope.current.id])) {
    throw deny();
  }
};

module.exports = {
  restrictQuery,
  checkRecord,
  checkTeamSave,
  checkUserSave
};
