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
  { id: 'teamless-admin', roleIds: ['ROLE_SYSTEM_ADMINISTRATOR'] },
  { id: 'created-by-teamless', createdBy: 'teamless-user' },
  { id: 'created-by-city', createdBy: 'city-user' },
  { id: 'created-by-other', createdBy: 'state-user' }
];

async function setup({ applyGeographicRestrictions = true, requireTeamOnUserCreation = false, extraTeams = [] } = {}) {
  const dataSource = new DataSource('memory');
  const id = { type: 'string', id: true, generated: false };
  const Outbreak = dataSource.define('outbreak', { id, applyGeographicRestrictions: 'boolean', requireTeamOnUserCreation: 'boolean' });
  const Team = dataSource.define('team', { id, userIds: ['string'], locationIds: ['string'], deleted: 'boolean' });
  const User = dataSource.define('user', {
    id,
    email: 'string',
    createdBy: 'string',
    disregardGeographicRestrictions: 'boolean',
    roleIds: ['string'],
    teamIds: ['string']
  });
  User.validatesUniquenessOf('email', { allowNull: true });
  await Outbreak.create({ id: 'outbreak', applyGeographicRestrictions, requireTeamOnUserCreation });
  await Team.create(TEAMS.concat(extraTeams));
  await User.create(USERS);

  Team.rawFind = async () => (await Team.find()).map((team) => team.toObject());
  User.helpers = {
    // same rule as the real model
    applyGeographicRestrictions: (user, outbreak) => user.disregardGeographicRestrictions ?
      false :
      outbreak.applyGeographicRestrictions
  };
  const Location = {
    cache: {
      getSublocationsIds: async (locationIds) => {
        assert.ok(locationIds.length, 'the real method refuses an empty list');
        return locationIds.flatMap((locationId) => SUB_LOCATIONS[locationId]);
      }
    }
  };

  const app = { models: { outbreak: Outbreak, team: Team, user: User, location: Location } };
  Team.observe('before save', (context) => teamScope.checkTeamSave(app, context));
  User.observe('before save', (context) => teamScope.checkUserSave(app, context));
  User.observe('after save', (context) => teamScope.addUserToTeams(app, context));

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
    importOptions: (userId, fields) => teamScope.restrictForeignKeyFields(app, requestOf(userId).authData.user, fields),
    startImport: (userId) => teamScope.checkImport(app, { req: requestOf(userId) }),
    membersOf: async (teamId) => [...(await Team.findById(teamId)).userIds],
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
  assert.deepEqual(await list('team', 'exempt-user'), ALL_TEAMS);
  assert.deepEqual(await list('user', 'exempt-user'), ALL_USERS);
  await open('team', 'team-city2', 'exempt-user');
  assert.deepEqual(await list('team', 'city-user', null), ALL_TEAMS);
  await (await Team.findById('team-city2')).updateAttributes({ locationIds: [] }, as('exempt-user'));

  const unrestricted = await setup({ applyGeographicRestrictions: false });
  assert.deepEqual(await unrestricted.list('team', 'city-user'), ALL_TEAMS);
  assert.deepEqual(await unrestricted.list('user', 'city-user'), ALL_USERS);
  assert.deepEqual(await unrestricted.list('user', 'teamless-user'), ALL_USERS);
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

const NO_TEAM = { code: 'CURRENT_USER_WITHOUT_TEAM', statusCode: 403 };

test('a user without a team sees no teams and no users', async () => {
  const { list, query, Team, User } = await setup();
  assert.deepEqual(await list('team', 'teamless-user'), []);
  assert.deepEqual(await list('user', 'teamless-user'), []);
  for (const [modelName, Model] of [['team', Team], ['user', User]]) {
    assert.equal(await Model.count((await query(modelName, 'count', {}, 'teamless-user')).where), 0);
  }
});

test('a user without a team reaches only the own record', async () => {
  const { Team, User, open, as, startImport } = await setup();
  const options = as('teamless-user');
  await open('user', 'teamless-user', 'teamless-user');
  await (await User.findById('teamless-user')).updateAttributes({ firstName: 'x' }, options);
  for (const [modelName, id] of [['team', 'team-city'], ['user', 'city-user'], ['user', 'created-by-teamless']]) {
    await assert.rejects(open(modelName, id, 'teamless-user'), NO_TEAM);
  }
  await assert.rejects(startImport('teamless-user'), NO_TEAM);
  await assert.rejects((await Team.findById('team-city')).updateAttributes({ name: 'x' }, options), NO_TEAM);
  await assert.rejects((await Team.findById('team-city')).updateAttributes({ deleted: true }, options), NO_TEAM);
  await assert.rejects((await User.findById('city-user')).updateAttributes({ firstName: 'x' }, options), NO_TEAM);
  await assert.rejects(Team.create({ id: 'new-team', userIds: ['teamless-user'], locationIds: ['city'] }, options), NO_TEAM);
  await assert.rejects(User.create({ id: 'new-user' }, options), NO_TEAM);
  await assert.rejects(User.create({ id: 'new-user', teamIds: ['team-city'] }, options), NO_TEAM);
  assert.equal(await User.count({ id: 'new-user' }), 0);
  await startImport('city-user');
  await startImport('exempt-user');
});

test('the access follows the user in and out of a team', async () => {
  const { Team, list } = await setup();
  const team = await Team.findById('team-city-empty');
  await team.updateAttributes({ userIds: ['teamless-user'] });
  assert.deepEqual(await list('team', 'teamless-user'), ['team-city', 'team-city-b', 'team-city-empty']);
  await team.updateAttributes({ userIds: [] });
  assert.deepEqual(await list('team', 'teamless-user'), []);
});

test('a system administrator without a team still sees everything, and in a team follows the team', async () => {
  const { Team, User, list, open, as, startImport } = await setup();
  assert.deepEqual(await list('team', 'teamless-admin'), ALL_TEAMS);
  assert.deepEqual(await list('user', 'teamless-admin'), ALL_USERS);
  await open('team', 'team-city2', 'teamless-admin');
  await startImport('teamless-admin');
  await User.create({ id: 'new-user' }, as('teamless-admin'));
  await (await Team.findById('team-city')).updateAttributes({ userIds: ['teamless-user', 'teamless-admin'] }, as('teamless-admin'));
  assert.deepEqual(await list('team', 'teamless-admin'), ['team-city', 'team-city-b', 'team-city-empty']);
});

test('a team without locations gives access only to the team and its members', async () => {
  const { Team, list, as } = await setup({
    extraTeams: [
      { id: 'team-no-location-2', userIds: ['free-user', 'city2-user'], locationIds: null },
      { id: 'team-no-location-other', userIds: ['colleague'], locationIds: [] }
    ]
  });
  assert.deepEqual(await list('team', 'free-user'), ['team-no-location', 'team-no-location-2']);
  assert.deepEqual(await list('user', 'free-user'), ['city2-user', 'free-user']);
  assert.deepEqual(await list('team', 'city2-user'), ['team-city2', 'team-no-location-2']);

  const team = await Team.findById('team-no-location');
  await team.updateAttributes({ name: 'x', locationIds: [] }, as('free-user'));
  await assert.rejects(team.updateAttributes({ locationIds: ['state'] }, as('free-user')), { code: 'TEAM_LOCATIONS_OUTSIDE_USER_AREA' });
  await assert.rejects(Team.create({ id: 'new-team', userIds: [], locationIds: ['city'] }, as('free-user')), { code: 'TEAM_LOCATIONS_OUTSIDE_USER_AREA' });
});

test('a new user is added to the chosen teams', async () => {
  const { User, list, membersOf, as } = await setup();
  await User.create({ id: 'new-user', createdBy: 'state-user', teamIds: ['team-city', 'team-city2', 'team-city'] }, as('state-user'));
  assert.deepEqual(await membersOf('team-city'), ['city-user', 'colleague', 'new-user']);
  assert.deepEqual(await membersOf('team-city2'), ['city2-user', 'both-user', 'new-user']);
  assert.equal((await User.findById('new-user')).toObject().teamIds, undefined);
  assert.ok((await list('user', 'city-user')).includes('new-user'));

  await User.create({ id: 'free-choice', teamIds: ['team-no-location'] }, as('exempt-user'));
  assert.deepEqual(await membersOf('team-no-location'), ['free-user', 'free-choice']);
  await User.create({ id: 'no-choice', teamIds: [] }, as('city-user'));
});

test('users created at the same time are all added to the team', async () => {
  const { User, membersOf, as } = await setup();
  const ids = ['new-1', 'new-2', 'new-3', 'new-4'];
  await Promise.all(ids.map((id) => User.create({ id, createdBy: 'city-user', teamIds: ['team-city'] }, as('city-user'))));
  assert.deepEqual((await membersOf('team-city')).sort(), ['city-user', 'colleague', ...ids]);
});

test('an invalid team or user does not leave a user or a member behind', async () => {
  const { Team, User, membersOf, as } = await setup();
  const denied = { code: 'USER_TEAMS_NOT_ALLOWED', statusCode: 403 };
  for (const [userId, teamIds] of [
    ['city-user', ['team-city2']],
    ['city-user', ['team-city', 'team-state']],
    ['city-user', ['team-city', 'missing']],
    ['exempt-user', ['missing']],
    ['exempt-user', [{ neq: null }]]
  ]) {
    await assert.rejects(User.create({ id: 'new-user', teamIds }, as(userId)), denied);
  }
  assert.equal(await User.count({ id: 'new-user' }), 0);

  await User.create({ id: 'first', email: 'a@a.com' });
  await assert.rejects(User.create({ id: 'second', email: 'a@a.com', teamIds: ['team-city'] }, as('city-user')), { name: 'ValidationError' });
  assert.deepEqual(await membersOf('team-city'), ['city-user', 'colleague']);

  // the second team fails while it is being saved
  Team.observe('before save', async (context) => {
    if (context.currentInstance && context.currentInstance.id === 'team-city2' && context.data.userIds.includes('new-user')) {
      throw new Error('save failed');
    }
  });
  await assert.rejects(User.create({ id: 'new-user', createdBy: 'state-user', teamIds: ['team-city', 'team-city2'] }, as('state-user')), /save failed/);
  assert.equal(await User.count({ id: 'new-user' }), 0);
  assert.deepEqual(await membersOf('team-city'), ['city-user', 'colleague']);
});

test('the active outbreak can require a team for new users', async () => {
  for (const applyGeographicRestrictions of [true, false]) {
    const { User, membersOf, as } = await setup({ applyGeographicRestrictions, requireTeamOnUserCreation: true });
    const required = { code: 'USER_TEAM_REQUIRED', statusCode: 422 };
    for (const userId of ['city-user', 'exempt-user', 'teamless-admin']) {
      for (const teamIds of [undefined, null, [], ['']]) {
        await assert.rejects(User.create({ id: 'new-user', teamIds }, as(userId)), required);
      }
    }
    await User.create({ id: 'new-user', createdBy: 'city-user', teamIds: ['team-city'] }, as('city-user'));
    assert.deepEqual(await membersOf('team-city'), ['city-user', 'colleague', 'new-user']);

    // only applies to new users, and never to syncs or to the system
    await (await User.findById('created-by-city')).updateAttributes({ firstName: 'x' }, as('city-user'));
    await User.create({ id: 'synced' }, as('city-user', { _sync: true }));
    await User.create({ id: 'system' });
  }
});

test('an update never changes or stores the teams of the user', async () => {
  const { User, membersOf, as } = await setup();
  await (await User.findById('colleague')).updateAttributes({ firstName: 'x', teamIds: ['team-city-empty'] }, as('city-user'));
  assert.equal((await User.findById('colleague')).toObject().teamIds, undefined);
  assert.deepEqual(await membersOf('team-city-empty'), []);
});

test('an import offers only the teams that the user can reach', async () => {
  const { importOptions, Team } = await setup();
  const fields = { activeOutbreakId: { modelName: 'outbreak' }, 'teamIds[]': { modelName: 'team', labelProperty: 'name' } };
  const restricted = await importOptions('city-user', fields);
  assert.deepEqual(restricted.activeOutbreakId, { modelName: 'outbreak' });
  assert.equal(restricted['teamIds[]'].labelProperty, 'name');
  assert.equal(await Team.count(restricted['teamIds[]'].filter), 3);
  assert.equal(await Team.count((await importOptions('teamless-user', fields))['teamIds[]'].filter), 0);
  assert.deepEqual(await importOptions('exempt-user', fields), fields);
  assert.equal(await importOptions('city-user', undefined), undefined);
});
