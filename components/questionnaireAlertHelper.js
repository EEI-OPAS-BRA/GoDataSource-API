'use strict';

/**
 * Questionnaire alert rule notifications
 * When a record is saved with questionnaire answers that satisfy a question alert rule
 * ( the "symptom alerts" displayed while filling the questionnaire ), a notification occurrence is created
 * so the alert also shows up in the notifications bell
 */

const app = require('../server/server');
const localizationHelper = require('./localizationHelper');

// occurrence source
const SOURCE = 'questionnaireAlert';

// notification texts ( translated by the client )
const TITLE_TOKEN = 'LNG_TEAM_NOTIFICATION_QUESTIONNAIRE_ALERT_TITLE';
const DEFAULT_MESSAGE_TOKEN = 'LNG_QUESTIONNAIRE_ALERT_RULE_DEFAULT_MESSAGE';

// alert rules apply only to multiple answers questions
const MULTIPLE_ANSWERS_TYPE = 'LNG_REFERENCE_DATA_CATEGORY_QUESTION_ANSWER_TYPE_MULTIPLE_ANSWERS';

// usual place of residence address type
const USUAL_PLACE_OF_RESIDENCE = 'LNG_REFERENCE_DATA_CATEGORY_ADDRESS_TYPE_USUAL_PLACE_OF_RESIDENCE';

// red severity
const SEVERITY_RED = 'LNG_TEAM_NOTIFICATION_SEVERITY_RED';

// person type => investigation / follow-up template
const PERSON_TYPE = {
  case: 'LNG_REFERENCE_DATA_CATEGORY_PERSON_TYPE_CASE',
  contact: 'LNG_REFERENCE_DATA_CATEGORY_PERSON_TYPE_CONTACT',
  event: 'LNG_REFERENCE_DATA_CATEGORY_PERSON_TYPE_EVENT',
  contactOfContact: 'LNG_REFERENCE_DATA_CATEGORY_PERSON_TYPE_CONTACT_OF_CONTACT'
};

/**
 * Convert a value ( model instance / plain object ) to a plain object
 */
function toPlain(value) {
  return value && typeof value.toJSON === 'function' ?
    value.toJSON() :
    value;
}

/**
 * Check if the alert rule of a question is satisfied by the selected answer values
 * ( same logic as the client )
 * @param question
 * @param selectedValues
 * @return {boolean}
 */
function isAlertRuleSatisfied(question, selectedValues) {
  if (
    !question ||
    !question.alertRuleEnabled ||
    question.answerType !== MULTIPLE_ANSWERS_TYPE ||
    !Array.isArray(question.answers) ||
    !question.answers.length
  ) {
    return false;
  }

  // map selected values
  const selected = {};
  (selectedValues || []).forEach((value) => {
    selected[value] = true;
  });

  // check answers
  let counted = 0;
  let hasRuleAnswers = false;
  for (const answer of question.answers) {
    // answer not part of the rule ?
    if (
      !answer.alertRuleCounts &&
      !answer.alertRuleRequired
    ) {
      continue;
    }

    // part of the rule
    hasRuleAnswers = true;

    // selected ?
    if (selected[answer.value]) {
      counted++;
    } else if (answer.alertRuleRequired) {
      // required answer missing
      return false;
    }
  }

  // nothing to count ?
  if (!hasRuleAnswers) {
    return false;
  }

  // check minimum
  return counted >= (question.alertRuleMinAnswers > 0 ? question.alertRuleMinAnswers : 1);
}

/**
 * Retrieve all questions with an alert rule ( including sub-questions )
 * @param questions
 * @param result
 * @return {Array}
 */
function getAlertRuleQuestions(questions, result = []) {
  (questions || []).forEach((question) => {
    if (!question) {
      return;
    }

    // question with alert rule
    if (
      question.alertRuleEnabled &&
      !question.inactive &&
      question.answerType === MULTIPLE_ANSWERS_TYPE
    ) {
      result.push(question);
    }

    // sub-questions
    getAlertRuleQuestions(question.additionalQuestions, result);
    (question.answers || []).forEach((answer) => {
      getAlertRuleQuestions(answer && answer.additionalQuestions, result);
    });
  });

  // finished
  return result;
}

/**
 * Determine the questions whose alert rule is satisfied by the given answers
 * @param alertQuestions
 * @param questionnaireAnswers
 * @return {Object} variable => question
 */
function getSatisfiedQuestions(alertQuestions, questionnaireAnswers) {
  const satisfied = {};
  const answers = toPlain(questionnaireAnswers) || {};
  alertQuestions.forEach((question) => {
    const questionAnswers = answers[question.variable];
    if (
      Array.isArray(questionAnswers) &&
      questionAnswers.some((answer) => isAlertRuleSatisfied(
        question,
        answer && Array.isArray(answer.value) ?
          answer.value :
          []
      ))
    ) {
      satisfied[question.variable] = question;
    }
  });

  // finished
  return satisfied;
}

/**
 * Retrieve the teams that cover a location ( the location itself or any of its parents )
 * @param locationId
 * @return {Promise<Array<string>>}
 */
function getTeamsCoveringLocation(locationId) {
  if (!locationId) {
    return Promise.resolve([]);
  }

  return new Promise((resolve, reject) => {
    app.models.location.getParentLocationsWithDetails(
      [locationId],
      [], {
        fields: ['id', 'parentLocationId']
      },
      (err, locations) => {
        if (err) {
          return reject(err);
        }

        resolve((locations || []).map((location) => location.id));
      }
    );
  })
    .then((locationIds) => {
      // make sure the location itself is included
      if (locationIds.indexOf(locationId) === -1) {
        locationIds.push(locationId);
      }

      return app.models.team
        .find({
          where: {
            locationIds: {
              inq: locationIds
            }
          },
          fields: ['id']
        });
    })
    .then((teams) => teams.map((team) => team.id));
}

/**
 * Person display name
 */
function getPersonName(person) {
  if (!person) {
    return '';
  }

  // events have a name
  if (person.type === PERSON_TYPE.event) {
    return person.name || person.visualId || '';
  }

  // cases / contacts
  const name = [person.firstName, person.middleName, person.lastName]
    .filter((item) => !!item)
    .join(' ');
  return name || person.visualId || '';
}

/**
 * Create the notification occurrences for the questions whose alert rule just became satisfied
 * @param data
 * @return {Promise}
 */
function createOccurrences(data) {
  const person = data.person;

  // determine recipients
  const usualAddress = person && Array.isArray(person.addresses) ?
    (
      person.addresses.find((address) => address && address.typeId === USUAL_PLACE_OF_RESIDENCE) ||
      person.addresses[0]
    ) :
    null;

  return getTeamsCoveringLocation(usualAddress && usualAddress.locationId)
    .then((teamIds) => {
      // responsible teams
      [
        person && person.followUpTeamId,
        data.teamId
      ].forEach((teamId) => {
        if (
          teamId &&
          teamIds.indexOf(teamId) === -1
        ) {
          teamIds.push(teamId);
        }
      });

      // the user that saved the record receives it too
      const userIds = data.userId ? [data.userId] : [];

      // no recipients ?
      if (
        !teamIds.length &&
        !userIds.length
      ) {
        return;
      }

      // create occurrences
      const triggeredAt = localizationHelper.now().toDate();
      const personName = getPersonName(person);
      return Promise.all(data.questions.map((question) => app.models.teamNotificationOccurrence
        .create({
          source: SOURCE,
          outbreakId: data.outbreakId,
          teamIds: teamIds,
          userIds: userIds,
          title: TITLE_TOKEN,
          message: question.alertRuleMessage && question.alertRuleMessage.trim() ?
            question.alertRuleMessage.trim() :
            DEFAULT_MESSAGE_TOKEN,
          severity: SEVERITY_RED,
          triggeredAt: triggeredAt,
          readBy: [],
          dismissedBy: [],
          recordType: data.recordType,
          recordId: data.recordId,
          personId: person ? person.id : undefined,
          personType: person ? person.type : undefined,
          personName: personName,
          questionText: question.text,
          questionVariable: question.variable
        })));
    });
}

/**
 * Attach the questionnaire alert hooks to a model
 * @param Model
 * @param config
 *  - recordType: record type stored in the occurrence ( case, contact, event, followUp, labResult )
 *  - getTemplateKey(record, person): outbreak template used by the record questionnaire
 *  - getPersonId(record): optional; the person the record belongs to ( defaults to the record itself )
 *  - personType: type of the person when the record is the person itself ( case, contact & event models hide the type property )
 */
function attach(Model, config) {
  /**
   * Keep the answers saved before the change
   */
  Model.observe('before save', function (ctx, next) {
    // bulk updates aren't handled
    if (
      !ctx.instance &&
      !ctx.currentInstance
    ) {
      return next();
    }

    // nothing changed in the questionnaire ?
    if (
      ctx.data &&
      ctx.data.questionnaireAnswers === undefined
    ) {
      return next();
    }

    // update with the current instance
    ctx.hookState = ctx.hookState || {};
    if (ctx.currentInstance) {
      ctx.hookState.questionnaireAlertCheck = true;
      ctx.hookState.questionnaireAlertPreviousAnswers = toPlain(ctx.currentInstance.questionnaireAnswers) || {};
      return next();
    }

    // instance save - retrieve the stored answers ( nothing stored for new records )
    if (!ctx.instance.id) {
      ctx.hookState.questionnaireAlertCheck = true;
      ctx.hookState.questionnaireAlertPreviousAnswers = {};
      return next();
    }
    Model
      .findOne({
        where: {
          id: ctx.instance.id
        },
        fields: ['id', 'questionnaireAnswers'],
        deleted: true
      })
      .then((previous) => {
        ctx.hookState.questionnaireAlertCheck = true;
        ctx.hookState.questionnaireAlertPreviousAnswers = previous ?
          toPlain(previous.questionnaireAnswers) || {} :
          {};
        next();
      })
      .catch(() => {
        // never block saving because of notifications
        next();
      });
  });

  /**
   * Notify alert rules that became satisfied
   */
  Model.observe('after save', function (ctx, next) {
    // nothing to check ?
    if (
      !ctx.hookState ||
      !ctx.hookState.questionnaireAlertCheck ||
      !ctx.instance ||
      ctx.instance.deleted
    ) {
      return next();
    }

    // record data
    const record = ctx.instance.toJSON();
    const previousAnswers = ctx.hookState.questionnaireAlertPreviousAnswers || {};
    if (
      !record.outbreakId ||
      !record.questionnaireAnswers
    ) {
      return next();
    }

    // current user
    const user = app.utils.remote.getUserFromOptions(ctx.options);

    // check in background - never block or fail saving because of notifications
    next();

    // retrieve person
    const personId = config.getPersonId ?
      config.getPersonId(record) :
      record.id;
    const personPromise = config.getPersonId ?
      (
        personId ?
          app.models.person.findById(personId).then((person) => person ? person.toJSON() : null) :
          Promise.resolve(null)
      ) :
      Promise.resolve(Object.assign({
        type: config.personType
      }, record));

    Promise.all([
      app.models.outbreak.findById(record.outbreakId),
      personPromise
    ])
      .then(([outbreak, person]) => {
        if (!outbreak) {
          return;
        }

        // template
        const templateKey = config.getTemplateKey(record, person);
        const template = templateKey ?
          toPlain(outbreak[templateKey]) :
          null;
        const alertQuestions = getAlertRuleQuestions(template);
        if (!alertQuestions.length) {
          return;
        }

        // alerts that just became satisfied
        const before = getSatisfiedQuestions(alertQuestions, previousAnswers);
        const after = getSatisfiedQuestions(alertQuestions, record.questionnaireAnswers);
        const questions = Object.keys(after)
          .filter((variable) => !before[variable])
          .map((variable) => after[variable]);
        if (!questions.length) {
          return;
        }

        // notify
        return createOccurrences({
          outbreakId: record.outbreakId,
          recordType: config.recordType,
          recordId: record.id,
          teamId: record.teamId,
          person: person,
          userId: user ? user.id : undefined,
          questions: questions
        });
      })
      .catch((err) => {
        app.logger.error(`Failed to create questionnaire alert notifications for ${Model.modelName} "${record.id}": ${err && err.message ? err.message : err}`);
      });
  });
}

module.exports = {
  SOURCE: SOURCE,
  PERSON_TYPE: PERSON_TYPE,
  isAlertRuleSatisfied: isAlertRuleSatisfied,
  getAlertRuleQuestions: getAlertRuleQuestions,
  getSatisfiedQuestions: getSatisfiedQuestions,
  attach: attach
};
