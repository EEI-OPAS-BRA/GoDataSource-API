'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DataSource } = require('loopback-datasource-juggler');
const teamScope = require('../components/teamScope');

// state > city, city2
const SUB_LOCATIONS = {
  state: ['state', 'city', 'city2'],
  city: ['city'],
  city2: ['city2']
};

const TEAMS = [
  { id: 'team-state', userIds: ['state-user'], locationIds: ['state'] },
  { id: 'team-city', userIds: ['city-user', 'colleague'], locationIds: ['city'] },
  { id: 'team-city-empty', userIds: [], locationIds: ['city'] },
  { id: 'team-city2', userIds: ['city2-user', 'both-user'], locationIds: ['city2'] },
  { id: 'team-city-b', userIds: ['both-user'], locationIds: ['city'] },
  { id: 'team-mixed', userIds: ['mixed-user'], locationIds: ['city', 'city2'] },
  { id: 'team-no-location', userIds: ['free-user'], locationIds: [] }
];

const USERS = [
  { id: 'state-user' },
  { id: 'city-user' },
  { id: 'colleague' },
  { id: 'city2-user' },
  { id: 'both-user' },
  { id: 'mixed-user' },
  { id: 'free-user' },
  { id: 'teamless-user' },
  { id: 'exempt-user', disregardGeographicRestrictions: true },
  { id: 'created-by-city', createdBy: 'city-user' },
  { id: 'created-by-other', createdBy: 'state-user' }
];

async function setup({ applyGeographicRestrictions = true, extraTeams = [] } = {}) {
  const dataSource = new DataSource('memory');
  const id = { type: 'string', id: true, generated: false };
  const Outbreak = dataSource.define('outbreak', { id, applyGeographicRestrictions: 'boolean' });
  const Team = dataSource.define('team', { id, userIds: ['string'], locationIds: ['string'], deleted: 'boolean' });
  const User = dataSource.define('user', { id, createdBy: 'string', disregardGeographicRestrictions: 'boolean' });
  await Outbreak.create({ id: 'outbreak', applyGeographicRestrictions });
  await Team.create(TEAMS.concat(extraTeams));
  await User.create(USERS);

  Team.rawFind = async () => (await Team.find()).map((team) => team.toObject());
  User.helpers = {
    // same rules as the real model
    getUserAllowedLocationsIds: async ({ req, instance }) => {
      const user = req.authData.user;
      const teams = (await Team.find()).filter((team) => team.userIds.includes(user.id));
      if (
        user.disregardGeographicRestrictions ||
        !instance.applyGeographicRestrictions ||
        !teams.length ||
        teams.some((team) => !team.locationIds.length)
      ) {
        return undefined;
      }
      return teams.flatMap((team) => [...team.locationIds]).flatMap((locationId) => SUB_LOCATIONS[locationId]);
    }
  };

  const app = { models: { outbreak: Outbreak, team: Team, user: User } };
  Team.observe('before save', (context) => teamScope.checkTeamSave(app, context));
  User.observe('before save', (context) => teamScope.checkUserSave(app, context));

  const requestOf = (userId, activeOutbreakId = 'outbreak') => ({
    authData: {
      user: Object.assign({}, USERS.find((user) => user.id === userId), { activeOutbreakId })
    }
  });
  const query = async (modelName, methodName, args, userId, activeOutbreakId) => {
    const context = { args, method: { name: methodName }, req: requestOf(userId, activeOutbreakId) };
    await teamScope.restrictQuery(app, context, modelName);
    return context.args;
  };
  const list = async (modelName, userId, activeOutbreakId) => {
    const args = await query(modelName, 'find', {}, userId, activeOutbreakId);
    return (await app.models[modelName].find(args.filter)).map((record) => record.id).sort();
  };

  return {
    Team,
    User,
    query,
    list,
    open: (modelName, id, userId) => teamScope.checkRecord(app, { args: { id }, req: requestOf(userId) }, modelName),
    as: (userId, options) => Object.assign({ remotingContext: { req: requestOf(userId) } }, options)
  };
}

const ALL_TEAMS = TEAMS.map((team) => team.id).sort();
const ALL_USERS = USERS.map((user) => user.id).sort();

test('lists the teams of the user and the ones completely inside the area', async () => {
  const { list } = await setup();
  assert.deepEqual(await list('team', 'city-user'), ['team-city', 'team-city-b', 'team-city-empty']);
  assert.deepEqual(await list('team', 'both-user'), ['team-city', 'team-city-b', 'team-city-empty', 'team-city2', 'team-mixed']);
  assert.deepEqual(await list('team', 'state-user'), ALL_TEAMS.filter((id) => id !== 'team-no-location'));
});

test('lists the user, the members of the visible teams and the created users without a team', async () => {
  const { list } = await setup();
  assert.deepEqual(await list('user', 'city-user'), ['both-user', 'city-user', 'colleague', 'created-by-city']);
  assert.deepEqual(await list('user', 'city2-user'), ['both-user', 'city2-user']);
});

test('a created user follows the team after being added to one', async () => {
  const { list } = await setup({ extraTeams: [{ id: 'team-new', userIds: ['created-by-city'], locationIds: ['city2'] }] });
  assert.ok(!(await list('user', 'city-user')).includes('created-by-city'));
  assert.ok((await list('user', 'city2-user')).includes('created-by-city'));
});

test('nothing changes when the restriction does not apply', async () => {
  const { list, open, as, Team } = await setup();
  for (const userId of ['exempt-user', 'teamless-user', 'free-user']) {
    assert.deepEqual(await list('team', userId), ALL_TEAMS);
    assert.deepEqual(await list('user', userId), ALL_USERS);
    await open('team', 'team-city2', userId);
  }
  assert.deepEqual(await list('team', 'city-user', null), ALL_TEAMS);
  await (await Team.findById('team-city2')).updateAttributes({ locationIds: [] }, as('exempt-user'));

  const unrestricted = await setup({ applyGeographicRestrictions: false });
  assert.deepEqual(await unrestricted.list('team', 'city-user'), ALL_TEAMS);
  assert.deepEqual(await unrestricted.list('user', 'city-user'), ALL_USERS);
});

test('count and export keep the received conditions and flags', async () => {
  const { query, Team } = await setup();
  const count = await query('team', 'count', { where: { includeDeletedRecords: true, and: [{ id: 'team-city2' }] } }, 'city-user');
  assert.equal(count.where.includeDeletedRecords, true);
  assert.equal(await Team.count({ and: count.where.and }), 0);
  const exported = await query('team', 'exportFilteredTeams', { filter: { where: { useDbColumns: true } } }, 'city-user');
  assert.equal(exported.filter.where.useDbColumns, true);
  assert.equal(await Team.count({ and: exported.filter.where.and }), 3);
});

test('refuses to open records outside the area, but never the own user', async () => {
  const { open } = await setup();
  await open('team', 'team-city', 'city-user');
  await open('user', 'city-user', 'city-user');
  await open('user', 'created-by-city', 'city-user');
  for (const [modelName, id] of [['team', 'team-city2'], ['team', 'team-state'], ['team', 'missing'], ['user', 'city2-user'], ['user', 'created-by-other']]) {
    await assert.rejects(open(modelName, id, 'city-user'), { code: 'ACCESS_DENIED', statusCode: 403 });
  }
});

test('refuses to change or delete records outside the area', async () => {
  const { Team, User, as } = await setup();
  const options = as('city-user');
  await assert.rejects((await Team.findById('team-city2')).updateAttributes({ name: 'x' }, options), { code: 'ACCESS_DENIED' });
  await assert.rejects((await Team.findById('team-city2')).updateAttributes({ deleted: true }, options), { code: 'ACCESS_DENIED' });
  await assert.rejects((await User.findById('city2-user')).updateAttributes({ firstName: 'x' }, options), { code: 'ACCESS_DENIED' });
  await (await User.findById('colleague')).updateAttributes({ firstName: 'x' }, options);
  await (await User.findById('city-user')).updateAttributes({ firstName: 'x' }, options);
  await User.create({ id: 'new-user' }, options);
});

test('a team can only have locations inside the area of the user', async () => {
  const { Team, as } = await setup();
  const team = await Team.findById('team-city');
  const denied = { code: 'TEAM_LOCATIONS_OUTSIDE_USER_AREA', statusCode: 403 };
  for (const locationIds of [['city', 'city2'], ['state'], [], null]) {
    await assert.rejects(team.updateAttributes({ locationIds }, as('city-user')), denied);
    await assert.rejects(Team.create({ id: 'new-team', userIds: [], locationIds }, as('city-user')), denied);
  }
  await assert.rejects(team.updateAttributes({ 'locationIds.0': 'state' }, as('city-user')), { code: 'ACCESS_DENIED' });
  await Team.create({ id: 'new-team', userIds: ['city-user'], locationIds: ['city'] }, as('city-user'));
  await team.updateAttributes({ locationIds: ['city', 'city2'] }, as('state-user'));
});

test('only users that can be reached are added to a team, and the existing members stay', async () => {
  const { Team, as } = await setup({ extraTeams: [{ id: 'team-legacy', userIds: ['city-user', 'removed-user'], locationIds: ['city'] }] });
  const team = await Team.findById('team-city');
  for (const userId of ['city2-user', 'created-by-other', 'teamless-user']) {
    await assert.rejects(
      team.updateAttributes({ userIds: ['city-user', 'colleague', userId] }, as('city-user')),
      { code: 'TEAM_USERS_OUTSIDE_USER_AREA', statusCode: 403 }
    );
  }
  await team.updateAttributes({ userIds: ['city-user', 'colleague', 'both-user', 'created-by-city'] }, as('city-user'));
  await (await Team.findById('team-legacy')).updateAttributes({ userIds: ['city-user', 'removed-user', 'colleague'] }, as('city-user'));
});

test('the user can not leave or delete the only team', async () => {
  const { Team, as } = await setup();
  const denied = { code: 'TEAM_LAST_OF_CURRENT_USER', statusCode: 403 };
  const team = await Team.findById('team-city');
  await assert.rejects(team.updateAttributes({ userIds: ['colleague'] }, as('city-user')), denied);
  await assert.rejects(team.updateAttributes({ deleted: true }, as('city-user')), denied);
  await team.updateAttributes({ userIds: ['city-user'] }, as('city-user'));
  // still in team-city-b
  await (await Team.findById('team-city2')).updateAttributes({ userIds: ['city2-user'] }, as('both-user'));
  await assert.rejects((await Team.findById('team-city-b')).updateAttributes({ userIds: [] }, as('both-user')), denied);
});

test('syncs and system updates are not restricted', async () => {
  const { Team, User, as } = await setup();
  await (await Team.findById('team-city2')).updateAttributes({ locationIds: ['state'] }, as('city-user', { _sync: true }));
  await (await User.findById('city2-user')).updateAttributes({ loginRetriesCount: 0 });
});
