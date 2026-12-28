'use strict';

const { promisify } = require('util');
const _ = require('lodash');
const apiError = require('./apiError');

const deny = (scope) => scope.ownTeamIds.length ?
  apiError.getError('ACCESS_DENIED', {
    accessErrors: 'User is not allowed to access this record'
  }, 403) :
  apiError.getError('CURRENT_USER_WITHOUT_TEAM', {});

const hasMember = (team, userId) => (team.userIds || []).includes(userId);

/**
 * Users that are not restricted while they are not in a team
 * Someone has to be able to add the other users to teams
 */
const isExemptWithoutTeam = (user) => (user.roleIds || []).includes('ROLE_SYSTEM_ADMINISTRATOR');

/**
 * Outbreak with the settings that apply to teams and users, since they don't belong to an outbreak
 */
const getActiveOutbreak = async function (app, user) {
  return user && user.activeOutbreakId ?
    app.models.outbreak.findOne({
      where: {
        id: user.activeOutbreakId
      },
      fields: {
        id: true,
        applyGeographicRestrictions: true,
        requireTeamOnUserCreation: true
      }
    }) :
    null;
};

/**
 * Teams and users that a geographically restricted user can reach
 * @param app
 * @param user Logged in user
 * @return {Promise<Object|null>} null if there is no restriction to apply
 */
const getScope = async function (app, user) {
  const outbreak = await getActiveOutbreak(app, user);
  if (!outbreak || !app.models.user.helpers.applyGeographicRestrictions(user, outbreak)) {
    return null;
  }

  const teams = await app.models.team.rawFind({}, {
    projection: {
      userIds: 1,
      locationIds: 1
    }
  });
  const ownTeams = teams.filter((team) => hasMember(team, user.id));
  if (!ownTeams.length && isExemptWithoutTeam(user)) {
    return null;
  }

  const ownLocationIds = _.uniq(_.flatMap(ownTeams, (team) => team.locationIds || []));
  const area = new Set(ownLocationIds.length ? await app.models.location.cache.getSublocationsIds(ownLocationIds) : []);
  // a team without locations gives access to all cases, so it is never inside the area
  const isInsideArea = (ids) => !!(ids && ids.length) && ids.every((id) => area.has(id));
  const visibleTeams = teams.filter((team) => hasMember(team, user.id) || isInsideArea(team.locationIds));

  return {
    userId: user.id,
    isInsideArea,
    ownTeamIds: ownTeams.map((team) => team.id),
    where: {
      team: {
        id: {
          inq: visibleTeams.map((team) => team.id)
        }
      },
      user: !ownTeams.length ? {
        id: {
          inq: []
        }
      } : {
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
 * Check if all records exist and can be reached; the own record is always reached
 */
const areVisible = async function (app, scope, modelName, ids) {
  if (scope && modelName === 'user') {
    ids = _.without(ids, scope.userId);
  }
  const count = await app.models[modelName].count({
    and: [{
      id: {
        inq: ids
      }
    }, scope ? scope.where[modelName] : {}]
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
  if (!['count', 'findForFilters'].includes(context.method.name)) {
    container.filter = container.filter || {};
    container = container.filter;
  }
  container.where = container.where || {};
  container.where.and = [].concat(container.where.and || [], scope.where[modelName]);
};

/**
 * Limit the teams offered for the mapped fields of an import to the ones that can be reached
 */
const restrictForeignKeyFields = async function (app, user, foreignKeyFields) {
  const scope = _.some(foreignKeyFields, { modelName: 'team' }) ? await getScope(app, user) : null;
  return scope ?
    _.mapValues(foreignKeyFields, (field) => field.modelName === 'team' ? Object.assign({ filter: scope.where.team }, field) : field) :
    foreignKeyFields;
};

/**
 * Refuse a remote request on a record that can't be reached
 */
const checkRecord = async function (app, context, modelName) {
  const scope = await getScope(app, _.get(context, 'req.authData.user'));
  if (scope && !await areVisible(app, scope, modelName, [context.args.id])) {
    throw deny(scope);
  }
};

/**
 * Refuse an import started by a user without a team
 */
const checkImport = async function (app, context) {
  const scope = await getScope(app, _.get(context, 'req.authData.user'));
  if (scope && !scope.ownTeamIds.length) {
    throw deny(scope);
  }
};

/**
 * User that started a save; syncs and system updates are not restricted
 */
const getSaveUser = (context) => _.get(context, 'options._sync') ?
  undefined :
  _.get(context, 'options.remotingContext.req.authData.user');

/**
 * Restriction that applies to a save
 */
const getSaveScope = async function (app, context) {
  const user = getSaveUser(context);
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
    !scope.ownTeamIds.length ||
    (current && !await areVisible(app, scope, 'team', [current.id])) ||
    // dotted keys would change the lists without being validated
    Object.keys(data).some((key) => /^(userIds|locationIds)\./.test(key))
  ) {
    throw deny(scope);
  }

  const locationsChanged = !current ||
    (_.has(data, 'locationIds') && _.xor(data.locationIds, current.locationIds).length > 0);
  if (locationsChanged && !scope.isInsideArea(data.locationIds)) {
    throw apiError.getError('TEAM_LOCATIONS_OUTSIDE_USER_AREA', {});
  }

  // without a team the user would have access to the cases of all locations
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
 * Validate a user create, update, delete or import
 * The teams of a new user are validated here and saved by addUserToTeams, since they are kept only in the team
 */
const checkUserSave = async function (app, context) {
  const teamIds = _.uniq(_.compact((context.instance && context.instance.teamIds) || []));
  if (context.instance) {
    context.instance.unsetAttribute('teamIds');
  } else {
    delete context.data.teamIds;
  }

  const user = getSaveUser(context);
  if (!user) {
    return;
  }

  const scope = await getSaveScope(app, context);
  if (scope && scope.current && !await areVisible(app, scope, 'user', [scope.current.id])) {
    throw deny(scope);
  }
  if (!context.isNewInstance) {
    return;
  }

  if (scope && !scope.ownTeamIds.length) {
    throw deny(scope);
  }
  if (teamIds.length) {
    if (!await areVisible(app, scope, 'team', teamIds)) {
      throw apiError.getError('USER_TEAMS_NOT_ALLOWED', {});
    }
    context.hookState.teamIds = teamIds;
  } else {
    const outbreak = await getActiveOutbreak(app, user);
    if (outbreak && outbreak.requireTeamOnUserCreation) {
      throw apiError.getError('USER_TEAM_REQUIRED', {});
    }
  }
};

// members are saved as a whole list, so users created at the same time are added one after the other
let pendingMembers = Promise.resolve();

/**
 * Add a new user to the teams chosen for it; the user is not kept if it can't be added to all of them
 */
const addUserToTeams = async function (app, context) {
  const teamIds = context.hookState.teamIds || [];
  if (!teamIds.length) {
    return;
  }

  const userId = context.instance.id;
  const changeMembers = async (teamId, change) => {
    const team = await app.models.team.findById(teamId);
    if (!team) {
      throw apiError.getError('USER_TEAMS_NOT_ALLOWED', {});
    }
    // the save changes the options, which are still used by the save of the user
    await team.updateAttributes({ userIds: change([...(team.userIds || [])], userId) }, Object.assign({}, context.options));
  };

  const adding = pendingMembers.then(async () => {
    const added = [];
    try {
      for (const teamId of teamIds) {
        await changeMembers(teamId, (userIds, id) => _.union(userIds, [id]));
        added.push(teamId);
      }
    } catch (error) {
      const connector = app.models.user.getDataSource().connector;
      await promisify(connector.destroy.bind(connector))(app.models.user.modelName, userId, {});
      for (const teamId of added) {
        await changeMembers(teamId, _.without);
      }
      throw error;
    }
  });
  pendingMembers = adding.catch(() => {});
  return adding;
};

module.exports = {
  restrictQuery,
  restrictForeignKeyFields,
  checkRecord,
  checkImport,
  checkTeamSave,
  checkUserSave,
  addUserToTeams
};
