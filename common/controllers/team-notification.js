'use strict';

const app = require('../../server/server');

module.exports = function (TeamNotification) {

  /**
   * Retrieve the ids of the teams the given user belongs to
   * @param userId
   * @return {Promise<Array<string>>}
   */
  function getUserTeamIds(userId) {
    return app.models.team
      .find({
        where: {
          userIds: userId
        },
        fields: ['id']
      })
      .then((teams) => teams.map((team) => team.id));
  }

  /**
   * Build the filter that matches the notification occurrences visible to a user
   * - the occurrence targets at least one of the user's teams ( teamIds, or teamId for legacy occurrences ) or the user directly ( userIds )
   * - the user has access to the occurrence outbreak ( users without outbreak restrictions access all outbreaks; legacy occurrences have no outbreak )
   * @param userId
   * @return {Promise<Object|null>}
   */
  function getUserOccurrencesWhere(userId) {
    return Promise.all([
      getUserTeamIds(userId),
      app.models.user.findById(userId, {
        fields: ['id', 'outbreakIds']
      })
    ])
      .then(([teamIds, user]) => {
        // recipients - user's teams or the user directly
        const recipients = [{
          userIds: userId
        }];
        if (teamIds.length) {
          recipients.push({
            teamIds: {
              inq: teamIds
            }
          }, {
            teamId: {
              inq: teamIds
            }
          });
        }

        // teams
        const conditions = [{
          or: recipients
        }, {
          dismissedBy: {
            nin: [userId]
          }
        }];

        // outbreaks
        const outbreakIds = user && user.outbreakIds && user.outbreakIds.length ?
          user.outbreakIds :
          null;
        if (outbreakIds) {
          conditions.push({
            or: [{
              outbreakId: {
                inq: outbreakIds
              }
            }, {
              outbreakId: null
            }]
          });
        }

        // finished
        return {
          and: conditions
        };
      });
  }

  /**
   * Flag notification occurrences whose record can't be opened by the current user
   * - personDeleted: the record was deleted after the alert was triggered
   * - personNoAccess: the record is outside the user's locations ( outbreak geographical restrictions )
   * @param history Notification occurrences
   * @param options
   * @return {Promise<Object[]>}
   */
  const flagUnavailableRecords = function (history, options) {
    // occurrences as plain objects
    const occurrences = history.map((occurrence) => occurrence.toJSON ? occurrence.toJSON() : occurrence);

    // nothing to check ?
    const personIds = [...new Set(occurrences
      .map((occurrence) => occurrence.personId)
      .filter((personId) => !!personId))];
    if (!personIds.length) {
      return Promise.resolve(occurrences);
    }

    // existing ( not deleted ) records
    return app.models.person
      .rawFind({
        _id: {
          $in: personIds
        }
      }, {
        projection: {
          _id: 1,
          type: 1,
          outbreakId: 1
        }
      })
      .then((people) => {
        // group existing records by outbreak & model
        const existingPersonIds = new Set();
        const groups = {};
        people.forEach((person) => {
          existingPersonIds.add(person.id);
          const modelName = app.models.person.typeToModelMap[person.type];
          if (
            !modelName ||
            !person.outbreakId
          ) {
            return;
          }
          const groupKey = `${person.outbreakId}|${modelName}`;
          groups[groupKey] = groups[groupKey] || {
            outbreakId: person.outbreakId,
            modelName: modelName,
            ids: []
          };
          groups[groupKey].ids.push(person.id);
        });

        // check geographical restrictions ( same rule used when opening the record )
        const remotingContext = options && options.remotingContext;
        const noAccessPersonIds = new Set();
        const groupsList = Object.values(groups);
        if (
          !remotingContext ||
          !remotingContext.req ||
          !remotingContext.req.authData ||
          !groupsList.length
        ) {
          return {
            existingPersonIds,
            noAccessPersonIds
          };
        }
        const outbreakIds = [...new Set(groupsList.map((group) => group.outbreakId))];
        return app.models.outbreak
          .find({
            where: {
              id: {
                inq: outbreakIds
              }
            }
          })
          .then((outbreaks) => {
            const outbreaksMap = {};
            outbreaks.forEach((outbreak) => {
              outbreaksMap[outbreak.id] = outbreak;
            });
            return Promise.all(groupsList.map((group) => {
              const outbreak = outbreaksMap[group.outbreakId];
              if (!outbreak) {
                return Promise.resolve();
              }
              const PersonModel = app.models[group.modelName];
              return PersonModel
                .addGeographicalRestrictions({
                  req: remotingContext.req,
                  outbreakModelInstance: outbreak
                }, {
                  id: {
                    inq: group.ids
                  },
                  outbreakId: group.outbreakId
                }, PersonModel.modelName)
                .then((where) => {
                  // no restrictions
                  if (!where) {
                    return;
                  }

                  // records the user can access
                  return PersonModel
                    .find({
                      where: where,
                      fields: {
                        id: true
                      }
                    })
                    .then((allowedPeople) => {
                      const allowedPersonIds = new Set(allowedPeople.map((person) => person.id));
                      group.ids.forEach((personId) => {
                        if (!allowedPersonIds.has(personId)) {
                          noAccessPersonIds.add(personId);
                        }
                      });
                    });
                });
            }));
          })
          .then(() => ({
            existingPersonIds,
            noAccessPersonIds
          }));
      })
      .then(({ existingPersonIds, noAccessPersonIds }) => occurrences.map((occurrence) => {
        if (occurrence.personId) {
          if (!existingPersonIds.has(occurrence.personId)) {
            occurrence.personDeleted = true;
          } else if (noAccessPersonIds.has(occurrence.personId)) {
            occurrence.personNoAccess = true;
          }
        }
        return occurrence;
      }));
  };

  /**
   * Retrieve the current user's unread notification occurrences count and the notification occurrences history
   * @param options
   * @param callback
   */
  TeamNotification.myOccurrences = function (options, callback) {
    const userId = app.utils.remote.getUserFromOptions(options).id;

    // default history count, in case system settings don't have one configured
    const defaultHistoryCount = 20;

    Promise.all([
      getUserOccurrencesWhere(userId),
      app.models.systemSettings.findOne()
    ])
      .then(([where, systemSettings]) => {
        // no teams, nothing to retrieve
        if (!where) {
          return {
            unreadCount: 0,
            history: []
          };
        }

        const historyCount = (
          systemSettings &&
          systemSettings.notificationSettings &&
          systemSettings.notificationSettings.historyCount
        ) || defaultHistoryCount;

        return Promise.all([
          app.models.teamNotificationOccurrence
            .count({
              and: [
                where, {
                  readBy: {
                    nin: [userId]
                  }
                }
              ]
            }),
          app.models.teamNotificationOccurrence
            .find({
              where: where,
              order: 'triggeredAt DESC',
              limit: historyCount
            })
        ])
          .then(([unreadCount, history]) => {
            return flagUnavailableRecords(history, options)
              .then((flaggedHistory) => ({
                unreadCount: unreadCount,
                history: flaggedHistory
              }));
          });
      })
      .then((result) => callback(null, result))
      .catch(callback);
  };

  /**
   * Mark a team notification occurrence as read by the current user
   * @param occurrenceId
   * @param options
   * @param callback
   */
  TeamNotification.markOccurrenceRead = function (occurrenceId, options, callback) {
    const userId = app.utils.remote.getUserFromOptions(options).id;

    app.models.teamNotificationOccurrence
      .findById(occurrenceId)
      .then((occurrence) => {
        if (!occurrence) {
          throw app.utils.apiError.getError('MODEL_NOT_FOUND', {
            model: app.models.teamNotificationOccurrence.modelName,
            id: occurrenceId
          });
        }

        const readBy = occurrence.readBy || [];
        if (readBy.indexOf(userId) === -1) {
          readBy.push(userId);
          return occurrence.updateAttributes({
            readBy: readBy
          });
        }

        return occurrence;
      })
      .then((occurrence) => callback(null, occurrence))
      .catch(callback);
  };

  /**
   * Remove a team notification occurrence from the current user notifications ( other users still see it )
   * @param occurrenceId
   * @param options
   * @param callback
   */
  TeamNotification.dismissOccurrence = function (occurrenceId, options, callback) {
    const userId = app.utils.remote.getUserFromOptions(options).id;

    app.models.teamNotificationOccurrence
      .findById(occurrenceId)
      .then((occurrence) => {
        if (!occurrence) {
          throw app.utils.apiError.getError('MODEL_NOT_FOUND', {
            model: app.models.teamNotificationOccurrence.modelName,
            id: occurrenceId
          });
        }

        const dismissedBy = occurrence.dismissedBy || [];
        if (dismissedBy.indexOf(userId) === -1) {
          dismissedBy.push(userId);
          return occurrence.updateAttributes({
            dismissedBy: dismissedBy
          });
        }
      })
      .then(() => callback())
      .catch(callback);
  };

  /**
   * Mark all team notification occurrences, for the teams the current user belongs to, as read by the current user
   * @param options
   * @param callback
   */
  TeamNotification.markAllOccurrencesRead = function (options, callback) {
    const userId = app.utils.remote.getUserFromOptions(options).id;

    getUserOccurrencesWhere(userId)
      .then((where) => {
        if (!where) {
          return [];
        }

        return app.models.teamNotificationOccurrence
          .find({
            where: {
              and: [
                where, {
                  readBy: {
                    nin: [userId]
                  }
                }
              ]
            }
          });
      })
      .then((occurrences) => {
        return Promise.all(occurrences.map((occurrence) => {
          const readBy = occurrence.readBy || [];
          readBy.push(userId);
          return occurrence.updateAttributes({
            readBy: readBy
          });
        }));
      })
      .then(() => callback())
      .catch(callback);
  };
};
