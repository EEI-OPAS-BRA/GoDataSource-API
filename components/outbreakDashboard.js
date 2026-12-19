'use strict';

/**
 * Questionnaire dashboard of an outbreak
 *
 * Each outbreak has one dashboard: a list of charts, each one showing the answers of one question
 * (or of one field of the case / contact) of the outbreak.
 * The way the answers are shown depends on the kind of variable (scale):
 * - nominal: categories without order (bar or pie chart)
 * - ordinal: categories with an order (bar chart, in the chosen order)
 * - discrete: whole numbers that are counted value by value (bar chart)
 * - continuous: numbers grouped in ranges (histogram)
 * - date: answers counted per day / week / month (line or bar chart)
 * - text: the most frequent free text answers (bar chart)
 */

const _ = require('lodash');
const app = require('../server/server');
const convertLoopbackFilterToMongo = require('./convertLoopbackFilterToMongo');

// answer types
const ANSWER_TYPE = {
  SINGLE: 'LNG_REFERENCE_DATA_CATEGORY_QUESTION_ANSWER_TYPE_SINGLE_ANSWER',
  MULTIPLE: 'LNG_REFERENCE_DATA_CATEGORY_QUESTION_ANSWER_TYPE_MULTIPLE_ANSWERS',
  NUMERIC: 'LNG_REFERENCE_DATA_CATEGORY_QUESTION_ANSWER_TYPE_NUMERIC',
  DATE: 'LNG_REFERENCE_DATA_CATEGORY_QUESTION_ANSWER_TYPE_DATE_TIME',
  TEXT: 'LNG_REFERENCE_DATA_CATEGORY_QUESTION_ANSWER_TYPE_FREE_TEXT'
};

// person types
const PERSON_TYPE = {
  CASE: 'LNG_REFERENCE_DATA_CATEGORY_PERSON_TYPE_CASE',
  CONTACT: 'LNG_REFERENCE_DATA_CATEGORY_PERSON_TYPE_CONTACT',
  EVENT: 'LNG_REFERENCE_DATA_CATEGORY_PERSON_TYPE_EVENT'
};

// kind of variable => charts that can show it (the first one is the suggested one)
const SCALE_CHARTS = {
  nominal: ['bar', 'pie'],
  ordinal: ['bar'],
  discrete: ['bar', 'boxplot'],
  continuous: ['histogram', 'boxplot'],
  date: ['line', 'bar'],
  text: ['bar']
};

// grouping of the date answers
const DATE_GROUPS = ['day', 'week', 'month'];

// crossing of 2 variables (of the same records)
// - kinds of variable that can be crossed (free text has too many different answers)
// - how the 2nd variable is shown: stacked, side by side or percent of each bar (100%)
// - most pairs of answers returned (2 numbers can have many)
const CROSS_SCALES = ['nominal', 'ordinal', 'discrete', 'continuous', 'date'];
const CROSS_MODES = ['stacked', 'grouped', 'percent'];
const MAX_CROSS_PAIRS = 20000;

/**
 * Charts of a crossing: the date (if any) goes on the axis, else the 1st variable; no pie (2 variables)
 */
const getCrossCharts = (scale, crossScale) => {
  const axisScale = crossScale === 'date' ? 'date' : scale;
  return SCALE_CHARTS[axisScale].filter((chart) => chart !== 'pie');
};

// cards (numbers in evidence instead of a chart)
// - highlight: one number (the chosen answers, or the most frequent one)
// - compare: the answers side by side
// - ranking: the most frequent answers
// - indicator: percent of the chosen answers, with alert colors
// - summary: mean, median & range of the numbers
// - coverage: how many records answered the question
// - custom: built by the user (what to measure, answers, display, colors)
const CARD_CHART = 'card';
const SCALE_CARDS = {
  nominal: ['highlight', 'compare', 'ranking', 'indicator', 'coverage', 'custom'],
  ordinal: ['highlight', 'compare', 'ranking', 'indicator', 'coverage', 'custom'],
  discrete: ['summary', 'highlight', 'ranking', 'indicator', 'coverage', 'custom'],
  continuous: ['summary', 'coverage', 'custom'],
  date: ['coverage', 'custom'],
  text: ['ranking', 'highlight', 'compare', 'indicator', 'coverage', 'custom']
};

// what a custom card can measure, per kind of variable
const CATEGORY_CARD_METRICS = ['count', 'percent', 'percentTotal', 'answered', 'coverage'];
const SCALE_CARD_METRICS = {
  nominal: CATEGORY_CARD_METRICS,
  ordinal: CATEGORY_CARD_METRICS,
  discrete: ['mean', 'median', 'min', 'max', 'count', 'percent', 'percentTotal', 'answered', 'coverage'],
  continuous: ['mean', 'median', 'min', 'max', 'answered', 'coverage'],
  date: ['answered', 'coverage'],
  text: CATEGORY_CARD_METRICS
};
const CARD_DISPLAYS = ['number', 'percent', 'both'];
const CARD_COLORS = ['primary', 'blue', 'orange', 'red', 'purple', 'green'];
const CARD_SIZES = ['small', 'half', 'full'];
// charts: widths in thirds of the row (charts saved as half are shown as third)
const CHART_SIZES = ['third', 'twoThirds', 'full'];
const BAR_ORIENTATIONS = ['vertical', 'horizontal'];
const MAX_CARD_LABEL_LENGTH = 120;
const MAX_CARD_VALUES = 100;

// limits
const MAX_CHARTS = 60;
const MAX_TITLE_LENGTH = 200;
const MAX_ORDER_VALUES = 500;
const MAX_BIN_EDGES = 30;
const TEXT_TOP_ANSWERS = 15;
const MIN_ANSWERED_TO_SELECT = 5;
const MIN_ANSWERED_RATIO_TO_SELECT = 0.2;

/**
 * Where the data of a chart comes from
 * - questionnaire: outbreak property that holds the questionnaire (questions of the chart)
 * - fields: fields of the record that can be shown (instead of questions)
 * - collection: where the records are; personType: type of the person (person collection) / of the person of the record
 * - dateField: field filtered by the period of the dashboard filters
 * - relationship collection: records with 2 persons (persons[].id); the person filters keep a record when one of them passes
 * - permission: needed to see the data
 * - records: what the records are; variables of sources with the same records can be crossed (e.g. fields & questionnaire of the cases)
 */
const SOURCES = {
  caseFields: {
    records: 'case',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CASE_FIELDS',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CASE_FIELDS_DESCRIPTION',
    collection: 'person',
    personType: PERSON_TYPE.CASE,
    dateField: 'dateOfReporting',
    permission: 'case_list',
    fields: [{
      variable: 'gender',
      text: 'LNG_CASE_FIELD_LABEL_GENDER',
      path: 'gender',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_GENDER'
    }, {
      variable: 'age',
      text: 'LNG_CASE_FIELD_LABEL_AGE',
      path: 'age.years',
      kind: 'number',
      binEdges: [18, 30, 45, 60]
    }, {
      variable: 'classification',
      text: 'LNG_CASE_FIELD_LABEL_CLASSIFICATION',
      path: 'classification',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_CASE_CLASSIFICATION'
    }, {
      variable: 'outcomeId',
      text: 'LNG_CASE_FIELD_LABEL_OUTCOME',
      path: 'outcomeId',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_OUTCOME'
    }, {
      variable: 'usualPlaceOfResidenceLocationId',
      text: 'LNG_PAGE_OUTBREAK_DASHBOARD_FIELD_RESIDENCE_LOCATION',
      path: 'usualPlaceOfResidenceLocationId',
      kind: 'location'
    }, {
      variable: 'occupation',
      text: 'LNG_CASE_FIELD_LABEL_OCCUPATION',
      path: 'occupation',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_OCCUPATION'
    }, {
      variable: 'pregnancyStatus',
      text: 'LNG_CASE_FIELD_LABEL_PREGNANCY_STATUS',
      path: 'pregnancyStatus',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_PREGNANCY_STATUS'
    }, {
      variable: 'riskLevel',
      text: 'LNG_CASE_FIELD_LABEL_RISK_LEVEL',
      path: 'riskLevel',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_RISK_LEVEL'
    }, {
      variable: 'dateOfReporting',
      text: 'LNG_CASE_FIELD_LABEL_DATE_OF_REPORTING',
      path: 'dateOfReporting',
      kind: 'date'
    }, {
      variable: 'dateOfOnset',
      text: 'LNG_CASE_FIELD_LABEL_DATE_OF_ONSET',
      path: 'dateOfOnset',
      kind: 'date'
    }, {
      variable: 'dateOfOutcome',
      text: 'LNG_CASE_FIELD_LABEL_DATE_OF_OUTCOME',
      path: 'dateOfOutcome',
      kind: 'date'
    }]
  },
  caseInvestigationTemplate: {
    records: 'case',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CASE_QUESTIONNAIRE',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CASE_QUESTIONNAIRE_DESCRIPTION',
    questionnaire: 'caseInvestigationTemplate',
    collection: 'person',
    personType: PERSON_TYPE.CASE,
    dateField: 'dateOfReporting',
    permission: 'case_list'
  },
  contactFields: {
    records: 'contact',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CONTACT_FIELDS',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CONTACT_FIELDS_DESCRIPTION',
    collection: 'person',
    personType: PERSON_TYPE.CONTACT,
    dateField: 'dateOfReporting',
    permission: 'contact_list',
    fields: [{
      variable: 'gender',
      text: 'LNG_CONTACT_FIELD_LABEL_GENDER',
      path: 'gender',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_GENDER'
    }, {
      variable: 'age',
      text: 'LNG_CONTACT_FIELD_LABEL_AGE',
      path: 'age.years',
      kind: 'number',
      binEdges: [18, 30, 45, 60]
    }, {
      variable: 'riskLevel',
      text: 'LNG_CONTACT_FIELD_LABEL_RISK_LEVEL',
      path: 'riskLevel',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_RISK_LEVEL'
    }, {
      variable: 'usualPlaceOfResidenceLocationId',
      text: 'LNG_PAGE_OUTBREAK_DASHBOARD_FIELD_RESIDENCE_LOCATION',
      path: 'usualPlaceOfResidenceLocationId',
      kind: 'location'
    }, {
      variable: 'occupation',
      text: 'LNG_CONTACT_FIELD_LABEL_OCCUPATION',
      path: 'occupation',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_OCCUPATION'
    }, {
      variable: 'dateOfReporting',
      text: 'LNG_CONTACT_FIELD_LABEL_DATE_OF_REPORTING',
      path: 'dateOfReporting',
      kind: 'date'
    }]
  },
  contactInvestigationTemplate: {
    records: 'contact',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CONTACT_QUESTIONNAIRE',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CONTACT_QUESTIONNAIRE_DESCRIPTION',
    questionnaire: 'contactInvestigationTemplate',
    collection: 'person',
    personType: PERSON_TYPE.CONTACT,
    dateField: 'dateOfReporting',
    permission: 'contact_list'
  },
  eventInvestigationTemplate: {
    records: 'event',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_EVENT_QUESTIONNAIRE',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_EVENT_QUESTIONNAIRE_DESCRIPTION',
    questionnaire: 'eventInvestigationTemplate',
    collection: 'person',
    personType: PERSON_TYPE.EVENT,
    dateField: 'date',
    permission: 'event_list'
  },
  caseFollowUpTemplate: {
    records: 'caseFollowUp',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CASE_FOLLOW_UP_QUESTIONNAIRE',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CASE_FOLLOW_UP_QUESTIONNAIRE_DESCRIPTION',
    questionnaire: 'caseFollowUpTemplate',
    collection: 'followUp',
    personType: PERSON_TYPE.CASE,
    dateField: 'date',
    permission: 'follow_up_list'
  },
  contactFollowUpTemplate: {
    records: 'contactFollowUp',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CONTACT_FOLLOW_UP_QUESTIONNAIRE',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_CONTACT_FOLLOW_UP_QUESTIONNAIRE_DESCRIPTION',
    questionnaire: 'contactFollowUpTemplate',
    collection: 'followUp',
    personType: PERSON_TYPE.CONTACT,
    dateField: 'date',
    permission: 'follow_up_list'
  },
  relationshipFields: {
    records: 'relationship',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_RELATIONSHIPS',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_RELATIONSHIPS_DESCRIPTION',
    collection: 'relationship',
    dateField: 'contactDate',
    permission: 'relationship_list',
    fields: [{
      variable: 'exposureTypeId',
      text: 'LNG_RELATIONSHIP_FIELD_LABEL_EXPOSURE_TYPE',
      path: 'exposureTypeId',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_EXPOSURE_TYPE'
    }, {
      variable: 'exposureFrequencyId',
      text: 'LNG_RELATIONSHIP_FIELD_LABEL_EXPOSURE_FREQUENCY',
      path: 'exposureFrequencyId',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_EXPOSURE_FREQUENCY'
    }, {
      variable: 'exposureDurationId',
      text: 'LNG_RELATIONSHIP_FIELD_LABEL_EXPOSURE_DURATION',
      path: 'exposureDurationId',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_EXPOSURE_DURATION'
    }, {
      variable: 'certaintyLevelId',
      text: 'LNG_RELATIONSHIP_FIELD_LABEL_CERTAINTY_LEVEL',
      path: 'certaintyLevelId',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_CERTAINTY_LEVEL'
    }, {
      variable: 'socialRelationshipTypeId',
      text: 'LNG_RELATIONSHIP_FIELD_LABEL_RELATION',
      path: 'socialRelationshipTypeId',
      kind: 'category',
      category: 'LNG_REFERENCE_DATA_CATEGORY_CONTEXT_OF_TRANSMISSION'
    }, {
      variable: 'clusterId',
      text: 'LNG_RELATIONSHIP_FIELD_LABEL_CLUSTER',
      path: 'clusterId',
      kind: 'cluster'
    }, {
      variable: 'contactDate',
      text: 'LNG_RELATIONSHIP_FIELD_LABEL_CONTACT_DATE',
      path: 'contactDate',
      kind: 'date'
    }]
  },
  labResultsTemplate: {
    records: 'labResult',
    label: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_LAB_RESULTS_QUESTIONNAIRE',
    description: 'LNG_PAGE_OUTBREAK_DASHBOARD_SOURCE_LAB_RESULTS_QUESTIONNAIRE_DESCRIPTION',
    questionnaire: 'labResultsTemplate',
    collection: 'labResult',
    dateField: 'dateSampleTaken',
    permission: 'lab_result_list'
  }
};

// order in which the sources are listed
const SOURCES_ORDER = [
  'caseFields',
  'caseInvestigationTemplate',
  'contactFields',
  'contactInvestigationTemplate',
  'eventInvestigationTemplate',
  'caseFollowUpTemplate',
  'contactFollowUpTemplate',
  'relationshipFields',
  'labResultsTemplate'
];

/**
 * Error with a code from apiErrors.json
 */
const error = (code, info) => app.utils.apiError.getError(code, info);

/**
 * Check if the logged user has a permission (directly or through the "all" permission of its group)
 */
const userHasPermission = (options, permission) => {
  const permissions = _.get(options, 'remotingContext.req.authData.user.permissionsList') || [];
  if (permissions.indexOf(permission) > -1) {
    return true;
  }
  const group = _.get(app.models.role, ['permissionGroupMap', permission]);
  return !!(group && permissions.indexOf(group.groupAllId) > -1);
};

/**
 * Questions of a questionnaire that can be shown in a chart, as a flat list (additional questions included)
 * Markup & file upload questions have no answer that can be counted
 */
const getChartableQuestions = (questions) => {
  const result = [];
  const chartableTypes = Object.values(ANSWER_TYPE);
  const walk = (list, parent) => {
    (list || []).forEach((question) => {
      if (!question || !question.variable) {
        return;
      }

      if (chartableTypes.indexOf(question.answerType) > -1) {
        result.push({
          variable: question.variable,
          text: question.text,
          answerType: question.answerType,
          multiAnswer: !!question.multiAnswer,
          inactive: !!question.inactive,
          parent: parent ? parent.variable : undefined,
          answers: (question.answers || []).map((answer) => ({
            value: answer.value,
            label: answer.label
          }))
        });
      }

      // additional questions
      (question.answers || []).forEach((answer) => walk(answer.additionalQuestions, question));
      walk(question.additionalQuestions, question);
    });
  };
  walk(questions);
  return result;
};

/**
 * Variables (questions or fields) of a source
 */
const getSourceVariables = (outbreak, sourceKey) => {
  const source = SOURCES[sourceKey];
  if (!source) {
    return [];
  }

  // fields
  if (source.fields) {
    return source.fields.map((field) => ({
      variable: field.variable,
      text: field.text,
      field
    }));
  }

  // questions
  return getChartableQuestions(outbreak[source.questionnaire]);
};

/**
 * Kinds of variable (scales) a variable can be shown as
 */
const getAllowedScales = (variable) => {
  if (variable.field) {
    switch (variable.field.kind) {
      case 'category':
        return ['nominal', 'ordinal'];
      case 'location':
      case 'cluster':
        return ['nominal'];
      case 'number':
        return ['continuous', 'discrete'];
      case 'date':
        return ['date'];
    }
    return [];
  }

  switch (variable.answerType) {
    case ANSWER_TYPE.SINGLE:
      return ['nominal', 'ordinal'];
    case ANSWER_TYPE.MULTIPLE:
      return ['nominal'];
    case ANSWER_TYPE.NUMERIC:
      return ['continuous', 'discrete'];
    case ANSWER_TYPE.DATE:
      return ['date'];
    case ANSWER_TYPE.TEXT:
      return ['text'];
  }
  return [];
};

/**
 * Mongo expression of the value of the most recent answer of a list of answers ({value, date})
 * (questions with answers over time keep several dated answers)
 */
const latestAnswerValue = (answers) => ({
  $let: {
    vars: {
      answers: {
        $cond: [{
          $isArray: answers
        }, answers, []]
      }
    },
    in: {
      $getField: {
        field: 'value',
        input: {
          $ifNull: [{
            $cond: [{
              // one answer (most questions): no need to look for the most recent
              $lte: [{
                $size: '$$answers'
              }, 1]
            }, {
              $first: '$$answers'
            }, {
              $reduce: {
                input: '$$answers',
                initialValue: null,
                in: {
                  $cond: [{
                    $or: [{
                      $eq: ['$$value', null]
                    }, {
                      $gt: [{
                        $ifNull: ['$$this.date', null]
                      }, {
                        $ifNull: ['$$value.date', null]
                      }]
                    }]
                  }, '$$this', '$$value']
                }
              }
            }]
          }, {}]
        }
      }
    }
  }
});

/**
 * Mongo expression of the value of a variable in a record
 * For questions, the most recent answer is used (questions with answers over time keep several dated answers)
 */
const getValueExpression = (variable, prefix) => {
  if (variable.field) {
    return `$${prefix || ''}${variable.field.path}`;
  }

  // answers of the question
  const answers = {
    $ifNull: [{
      $getField: {
        // literal: variables could have characters that mongo reads as operators
        field: {
          $literal: variable.variable
        },
        input: {
          $ifNull: [`$${prefix || ''}questionnaireAnswers`, {}]
        }
      }
    }, []]
  };

  // most recent answer
  return latestAnswerValue(answers);
};

/**
 * Condition (aggregation expression) of a value that was answered
 */
const answeredOf = (field) => ({
  $and: [{
    $ne: [{
      $ifNull: [field, null]
    }, null]
  }, {
    $ne: [field, '']
  }, {
    $ne: [field, []]
  }]
});
const answeredCondition = answeredOf('$value');

/**
 * Parse a date of the filters (YYYY-MM-DD or ISO date)
 */
const parseFilterDate = (value, endOfDay) => {
  if (!value || typeof value !== 'string') {
    return null;
  }
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value);
  if (isNaN(date.getTime())) {
    return null;
  }
  if (endOfDay) {
    date.setUTCHours(23, 59, 59, 999);
  }
  return date;
};

/**
 * Prefix the fields of a Mongo query (used to query the person joined to a follow-up / lab result)
 */
const prefixQueryFields = (query, prefix) => {
  if (Array.isArray(query)) {
    return query.map((item) => prefixQueryFields(item, prefix));
  }
  if (!_.isPlainObject(query)) {
    return query;
  }
  const result = {};
  Object.keys(query).forEach((key) => {
    if (key.startsWith('$')) {
      result[key] = prefixQueryFields(query[key], prefix);
    } else {
      result[`${prefix}${key}`] = query[key];
    }
  });
  return result;
};

/**
 * Mongo query of the persons that the user can see & that pass the person filters of the dashboard
 * Resolves with null when nothing restricts the persons
 */
const getPersonQuery = (sourceKey, filters, options) => {
  const source = SOURCES[sourceKey];
  const conditions = [];

  // classification of the case
  const classifications = _.isArray(filters.classifications) ?
    filters.classifications.filter((item) => typeof item === 'string') :
    [];
  const classificationApplies = source.personType === PERSON_TYPE.CASE || source.collection === 'labResult' || source.collection === 'relationship';
  if (classifications.length && classificationApplies) {
    conditions.push({
      classification: {
        $in: classifications
      }
    });
  }

  // locations (sub-locations included)
  const locationIds = _.isArray(filters.locationIds) ?
    filters.locationIds.filter((item) => typeof item === 'string') :
    [];
  let locationsPromise = Promise.resolve();
  if (locationIds.length) {
    locationsPromise = new Promise((resolve, reject) => {
      app.models.location.getSubLocations(locationIds, [], (err, allLocationIds) => {
        if (err) {
          return reject(err);
        }
        conditions.push({
          usualPlaceOfResidenceLocationId: {
            $in: allLocationIds
          }
        });
        resolve();
      });
    });
  }

  // geographical restrictions of the user
  const modelName = source.personType === PERSON_TYPE.CASE ?
    app.models.case.modelName : (
      source.personType === PERSON_TYPE.CONTACT ?
        app.models.contact.modelName :
        undefined
    );
  return locationsPromise
    .then(() => app.models.person.addGeographicalRestrictions(options.remotingContext, undefined, modelName))
    .then((restrictions) => {
      if (restrictions) {
        conditions.push(convertLoopbackFilterToMongo(restrictions));
      }
      return conditions.length ?
        {
          $and: conditions
        } :
        null;
    });
};

/**
 * Aggregation pipeline that ends with one document per record of the source: {value} ({value, value2} when crossed)
 * @param crossVariable Variable crossed with the 1st one (of a source with the same records)
 */
const getValuesPipeline = (outbreak, sourceKey, variable, filters, options, crossVariable) => {
  const source = SOURCES[sourceKey];

  // records of the outbreak
  const match = {
    outbreakId: outbreak.id,
    deleted: {
      $ne: true
    }
  };
  if (source.collection === 'person') {
    match.type = source.personType;
  }

  // period
  const dateFrom = parseFilterDate(filters.dateFrom);
  const dateTo = parseFilterDate(filters.dateTo, true);
  if (dateFrom || dateTo) {
    // dates can be stored as dates or as ISO strings
    const range = (toValue) => {
      const condition = {};
      dateFrom && (condition.$gte = toValue(dateFrom));
      dateTo && (condition.$lte = toValue(dateTo));
      return condition;
    };
    match.$or = [{
      [source.dateField]: range((date) => date)
    }, {
      [source.dateField]: range((date) => date.toISOString())
    }];
  }

  return getPersonQuery(sourceKey, filters, options)
    .then((personQuery) => {
      const pipeline = [{
        $match: match
      }];

      if (source.collection === 'person') {
        // persons
        personQuery && pipeline.push({
          $match: personQuery
        });
      } else if (source.collection === 'relationship') {
        // relationships: one of the 2 persons must be visible & pass the filters
        // (e.g. classification: the relationships of the cases with that classification)
        personQuery && pipeline.push({
          $lookup: {
            from: 'person',
            localField: 'persons.id',
            foreignField: '_id',
            as: 'person'
          }
        }, {
          $match: {
            person: {
              $elemMatch: {
                $and: [{
                  deleted: {
                    $ne: true
                  }
                }, personQuery]
              }
            }
          }
        });
      } else {
        // records of persons (follow-ups, lab results): the person of the record must be visible & pass the filters
        const personConditions = [{
          'person.deleted': {
            $ne: true
          }
        }];
        source.personType && personConditions.push({
          'person.type': source.personType
        });
        personQuery && personConditions.push(prefixQueryFields(personQuery, 'person.'));
        pipeline.push({
          $lookup: {
            from: 'person',
            localField: 'personId',
            foreignField: '_id',
            as: 'person'
          }
        }, {
          $unwind: '$person'
        }, {
          $match: {
            $and: personConditions
          }
        });
      }

      const projection = {
        _id: 0,
        value: getValueExpression(variable)
      };
      if (crossVariable) {
        projection.value2 = getValueExpression(crossVariable);
      }
      pipeline.push({
        $project: projection
      });
      return pipeline;
    });
};

/**
 * Collection of a source
 */
const getCollection = (sourceKey) => {
  const source = SOURCES[sourceKey];
  return app.dataSources.mongoDb.connector.collection(source.collection);
};

/**
 * Find a variable of a source
 */
const findVariable = (outbreak, sourceKey, variableName) => {
  return getSourceVariables(outbreak, sourceKey).find((item) => item.variable === variableName);
};

/**
 * Answer options of a variable (value & label), in the order of the questionnaire / reference data
 */
const getVariableOptions = (variable) => {
  if (!variable.field) {
    return Promise.resolve(variable.answers || []);
  }
  if (variable.field.kind !== 'category') {
    return Promise.resolve([]);
  }
  return app.models.referenceData
    .rawFind({
      categoryId: variable.field.category,
      deleted: {
        $ne: true
      }
    }, {
      projection: {
        _id: 1,
        value: 1,
        order: 1,
        active: 1
      },
      sort: {
        order: 1
      }
    })
    .then((items) => items.map((item) => ({
      value: item.id,
      label: item.value || item.id,
      inactive: item.active === false ? true : undefined
    })));
};

/**
 * Labels of the locations (values of the location fields)
 */
const getLocationLabels = (locationIds) => {
  const ids = (locationIds || []).filter((id) => typeof id === 'string');
  if (!ids.length) {
    return Promise.resolve({});
  }
  return app.models.location
    .rawFind({
      _id: {
        $in: ids
      }
    }, {
      projection: {
        _id: 1,
        name: 1
      }
    })
    .then((locations) => {
      const labels = {};
      locations.forEach((location) => {
        labels[location.id] = location.name;
      });
      return labels;
    });
};

/**
 * Names of the clusters (values of the cluster fields)
 */
const getClusterLabels = (clusterIds) => {
  const ids = (clusterIds || []).filter((id) => typeof id === 'string');
  if (!ids.length) {
    return Promise.resolve({});
  }
  return app.models.cluster
    .rawFind({
      _id: {
        $in: ids
      }
    }, {
      projection: {
        _id: 1,
        name: 1
      }
    })
    .then((clusters) => {
      const labels = {};
      clusters.forEach((cluster) => {
        labels[cluster.id] = cluster.name;
      });
      return labels;
    });
};

/**
 * Value used to count the answers of a kind of variable (aggregation expression of a field: '$value' / '$value2')
 * - text: without differences of case & spaces; numbers: as numbers; dates: the day (YYYY-MM-DD)
 */
const groupExpression = (scale, field) => {
  if (scale === 'text') {
    return {
      $toLower: {
        $trim: {
          input: {
            $toString: field
          }
        }
      }
    };
  }
  if (scale === 'continuous' || scale === 'discrete') {
    return {
      $convert: {
        input: field,
        to: 'double',
        onError: null,
        onNull: null
      }
    };
  }
  if (scale === 'date') {
    return {
      $cond: [{
        $eq: [{
          $type: field
        }, 'date']
      }, {
        $dateToString: {
          date: field,
          format: '%Y-%m-%d'
        }
      }, {
        $substrCP: [{
          $toString: field
        }, 0, 10]
      }]
    };
  }
  return field;
};

/**
 * Labels of the values of a location / cluster field (other variables: none)
 */
const getValueLabels = (variable, values) => {
  if (!variable.field || ['location', 'cluster'].indexOf(variable.field.kind) < 0) {
    return Promise.resolve(undefined);
  }
  const getLabels = variable.field.kind === 'location' ? getLocationLabels : getClusterLabels;
  return getLabels(values);
};

/**
 * Variable crossed with the 1st one: of a source with the same records, that the user can see & of a kind that can be crossed
 * Resolves with {variable, scale, sourceKey} / {notFound: true} (the questionnaire changed); rejects when the crossing is invalid
 */
const getCrossVariable = (outbreak, sourceKey, scale, cross, options) => {
  const crossSource = SOURCES[cross.source];
  if (!crossSource || crossSource.records !== SOURCES[sourceKey].records) {
    return Promise.reject(error('OUTBREAK_DASHBOARD_INVALID_SOURCE', {
      source: cross.source
    }));
  }
  if (!userHasPermission(options, crossSource.permission)) {
    return Promise.reject(error('OUTBREAK_DASHBOARD_SOURCE_ACCESS_DENIED', {
      source: cross.source
    }));
  }
  const variable = findVariable(outbreak, cross.source, cross.variable);
  if (!variable) {
    return Promise.resolve({
      notFound: true
    });
  }
  const scales = getAllowedScales(variable).filter((item) => CROSS_SCALES.indexOf(item) > -1);
  const crossScale = scales.indexOf(cross.scale) > -1 ? cross.scale : scales[0];
  if (!crossScale || CROSS_SCALES.indexOf(scale) < 0 || (scale === 'date' && crossScale === 'date')) {
    return Promise.reject(error('OUTBREAK_DASHBOARD_INVALID_SCALE', {
      variable: cross.variable,
      scale: cross.scale,
      allowed: scales.join(', ')
    }));
  }
  return Promise.resolve({
    variable,
    scale: crossScale,
    sourceKey: cross.source
  });
};

/**
 * Statistics of the answers of a variable
 * @param outbreak
 * @param data {source, variable, scale, filters: {dateFrom, dateTo, classifications, locationIds}, cross?: {source, variable, scale}}
 * - cross: 2nd variable (of the same records); the response gets the count of each pair of answers (records with both answers)
 * @param options
 * @returns {Promise<{total, answered, missing, values: [{value, count}], others?, labels?, cross?: {answered, values: [{value, value2, count}], labels?}}>}
 */
const getStatistics = (outbreak, data, options) => {
  data = data || {};
  const sourceKey = data.source;
  const source = SOURCES[sourceKey];
  if (!source) {
    return Promise.reject(error('OUTBREAK_DASHBOARD_INVALID_SOURCE', {
      source: sourceKey
    }));
  }

  // permission to see the data of the source
  if (!userHasPermission(options, source.permission)) {
    return Promise.reject(error('OUTBREAK_DASHBOARD_SOURCE_ACCESS_DENIED', {
      source: sourceKey
    }));
  }

  // variable (it can be missing if the questionnaire changed after the chart was made)
  const variable = findVariable(outbreak, sourceKey, data.variable);
  if (!variable) {
    return Promise.resolve({
      variableNotFound: true
    });
  }

  // kind of variable
  const scales = getAllowedScales(variable);
  const scale = scales.indexOf(data.scale) > -1 ? data.scale : scales[0];
  const filters = _.isPlainObject(data.filters) ? data.filters : {};

  // 2nd variable (crossing)
  const cross = _.isPlainObject(data.cross) && data.cross.source && data.cross.variable ? data.cross : null;
  const crossPromise = cross ?
    getCrossVariable(outbreak, sourceKey, scale, cross, options) :
    Promise.resolve(null);

  let crossed = null;
  return crossPromise
    .then((result) => {
      crossed = result && !result.notFound ? result : null;
      if (result && result.notFound) {
        crossed = {
          notFound: true
        };
      }
      return getValuesPipeline(outbreak, sourceKey, variable, filters, options, crossed && crossed.variable);
    })
    .then((pipeline) => {
      const facet = {
        total: [{
          $count: 'count'
        }],
        answered: [{
          $match: {
            $expr: answeredCondition
          }
        }, {
          $count: 'count'
        }],
        values: [{
          $match: {
            $expr: answeredCondition
          }
        }, {
          // multiple answers: each selected answer is counted
          $unwind: '$value'
        }, {
          $group: {
            _id: groupExpression(scale, '$value'),
            count: {
              $sum: 1
            }
          }
        }, {
          $match: {
            _id: {
              $nin: [null, '']
            }
          }
        }, {
          $sort: {
            count: -1,
            _id: 1
          }
        }]
      };

      // crossing: records with both answers & count of each pair of answers
      if (crossed && crossed.variable) {
        const bothAnswered = {
          $expr: {
            $and: [answeredCondition, answeredOf('$value2')]
          }
        };
        facet.crossAnswered = [{
          $match: bothAnswered
        }, {
          $count: 'count'
        }];
        facet.crossValues = [{
          $match: bothAnswered
        }, {
          $unwind: '$value'
        }, {
          $unwind: '$value2'
        }, {
          $group: {
            _id: {
              a: groupExpression(scale, '$value'),
              b: groupExpression(crossed.scale, '$value2')
            },
            count: {
              $sum: 1
            }
          }
        }, {
          $match: {
            '_id.a': {
              $nin: [null, '']
            },
            '_id.b': {
              $nin: [null, '']
            }
          }
        }, {
          // ties always in the same order (the chart does not change between loads)
          $sort: {
            count: -1,
            '_id.a': 1,
            '_id.b': 1
          }
        }, {
          $limit: MAX_CROSS_PAIRS
        }];
      }

      pipeline.push({
        $facet: facet
      });

      return getCollection(sourceKey)
        .aggregate(pipeline, {
          allowDiskUse: true
        })
        .toArray();
    })
    .then((result) => {
      const facet = result[0] || {};
      const total = _.get(facet, 'total[0].count', 0);
      const answered = _.get(facet, 'answered[0].count', 0);
      let values = (facet.values || []).map((item) => ({
        value: item._id,
        count: item.count
      }));

      const response = {
        source: sourceKey,
        variable: variable.variable,
        scale,
        multiple: variable.answerType === ANSWER_TYPE.MULTIPLE,
        total,
        answered,
        missing: total - answered
      };

      // free text: only the most frequent answers
      if (scale === 'text' && values.length > TEXT_TOP_ANSWERS) {
        response.others = values
          .slice(TEXT_TOP_ANSWERS)
          .reduce((sum, item) => sum + item.count, 0);
        response.othersDistinct = values.length - TEXT_TOP_ANSWERS;
        values = values.slice(0, TEXT_TOP_ANSWERS);
      }
      response.values = values;

      // crossing
      const crossValues = (facet.crossValues || []).map((item) => ({
        value: item._id.a,
        value2: item._id.b,
        count: item.count
      }));
      if (crossed && crossed.notFound) {
        response.cross = {
          variableNotFound: true
        };
      } else if (crossed) {
        response.cross = {
          source: crossed.sourceKey,
          variable: crossed.variable.variable,
          scale: crossed.scale,
          multiple: crossed.variable.answerType === ANSWER_TYPE.MULTIPLE,
          answered: _.get(facet, 'crossAnswered[0].count', 0),
          values: crossValues
        };
      }

      // labels of the locations / clusters
      return Promise.all([
        getValueLabels(variable, _.uniq(values.map((item) => item.value).concat(crossValues.map((item) => item.value)))),
        crossed && crossed.variable ?
          getValueLabels(crossed.variable, _.uniq(crossValues.map((item) => item.value2))) :
          Promise.resolve(undefined)
      ]).then(([labels, crossLabels]) => {
        labels && (response.labels = labels);
        crossLabels && (response.cross.labels = crossLabels);
        return response;
      });
    });
};

/**
 * Suggestion of how to show a variable, from its type & answers
 * - needsReview: the user should confirm the suggestion (it can't be known from the questionnaire alone)
 * - selected: shown by default when the dashboard is created
 */
const suggest = (variable, info, total) => {
  const scales = getAllowedScales(variable);
  const answeredCount = info.answered || 0;
  const suggestion = {
    scale: scales[0],
    chart: SCALE_CHARTS[scales[0]][0],
    needsReview: false,
    // shown by default only when enough records answered it (a chart of 2 answers among hundreds of records says little)
    selected: answeredCount > 0 && answeredCount >= Math.min(MIN_ANSWERED_TO_SELECT, total) && answeredCount >= total * MIN_ANSWERED_RATIO_TO_SELECT,
    reason: undefined
  };

  // categories
  if (suggestion.scale === 'nominal') {
    const optionsCount = (variable.answers || []).length || info.distinct || 0;
    suggestion.chart = variable.answerType !== ANSWER_TYPE.MULTIPLE && optionsCount > 0 && optionsCount <= 4 ?
      'pie' :
      'bar';
    if (variable.answerType === ANSWER_TYPE.MULTIPLE) {
      suggestion.reason = 'LNG_PAGE_OUTBREAK_DASHBOARD_REASON_MULTIPLE';
    }
  }

  // numbers: whole numbers with few different values are counted one by one, the others go in ranges
  if (suggestion.scale === 'continuous') {
    suggestion.needsReview = true;
    if (variable.field && variable.field.binEdges) {
      suggestion.bins = {
        mode: 'custom',
        edges: variable.field.binEdges
      };
      suggestion.needsReview = false;
      suggestion.reason = 'LNG_PAGE_OUTBREAK_DASHBOARD_REASON_AGE';
    } else if (info.integers && info.distinct > 0 && info.distinct <= 15 && info.range <= 30) {
      suggestion.scale = 'discrete';
      suggestion.chart = 'bar';
      suggestion.reason = 'LNG_PAGE_OUTBREAK_DASHBOARD_REASON_DISCRETE';
    } else {
      suggestion.bins = {
        mode: 'auto'
      };
      suggestion.reason = 'LNG_PAGE_OUTBREAK_DASHBOARD_REASON_CONTINUOUS';
    }
  }

  // dates: only the date of reporting is shown by default (the epidemic curve)
  if (suggestion.scale === 'date') {
    suggestion.dateGroup = info.daysSpan > 120 ? 'month' : (info.daysSpan > 31 ? 'week' : 'day');
    suggestion.selected = suggestion.selected && !!variable.field && variable.variable === 'dateOfReporting';
    if (suggestion.selected) {
      suggestion.reason = 'LNG_PAGE_OUTBREAK_DASHBOARD_REASON_EPI_CURVE';
    }
  }

  // free text: not shown by default (answers are rarely the same)
  if (suggestion.scale === 'text') {
    suggestion.selected = false;
    suggestion.reason = 'LNG_PAGE_OUTBREAK_DASHBOARD_REASON_TEXT';
  }

  // inactive questions
  if (variable.inactive) {
    suggestion.selected = false;
  }

  return suggestion;
};

/**
 * How many records answered each variable of a source (& what the numbers / dates look like)
 * One pass over the records: the answers of each record are unwound & grouped by variable
 * (a sub-pipeline per variable reads every record once per variable, which is slow with many records)
 */
const getSourceInfo = (outbreak, sourceKey, variables, options) => {
  if (!variables.length) {
    return Promise.resolve({
      total: 0,
      variables: {}
    });
  }

  const names = variables.map((variable) => variable.variable);
  const byScale = (scale) => variables
    .filter((variable) => getAllowedScales(variable)[0] === scale)
    .map((variable) => variable.variable);
  const numberVariables = byScale('continuous');
  const dateVariables = byScale('date');
  const categoryFields = variables
    .filter((variable) => variable.field && ['location', 'cluster', 'category'].indexOf(variable.field.kind) > -1)
    .map((variable) => variable.variable);
  const isField = !!SOURCES[sourceKey].fields;

  const fakeVariable = {
    field: {
      path: '_id'
    }
  };
  return getValuesPipeline(outbreak, sourceKey, fakeVariable, {}, options)
    .then((pipeline) => {
      // answered pairs {k: variable, v: value} of each record, filtered inside the record
      // (filtering after unwinding every answer of every record is much slower)
      pipeline[pipeline.length - 1] = {
        $project: {
          _id: 0,
          pairs: {
            $filter: {
              input: isField ?
                variables.map((variable) => ({
                  k: {
                    $literal: variable.variable
                  },
                  v: `$${variable.field.path}`
                })) : {
                  $map: {
                    input: {
                      $objectToArray: {
                        $ifNull: ['$questionnaireAnswers', {}]
                      }
                    },
                    in: {
                      k: '$$this.k',
                      v: latestAnswerValue('$$this.v')
                    }
                  }
                },
              cond: {
                $and: [{
                  $in: ['$$this.k', names]
                }, {
                  $ne: [{
                    $ifNull: ['$$this.v', null]
                  }, null]
                }, {
                  $ne: ['$$this.v', '']
                }, {
                  $ne: ['$$this.v', []]
                }]
              }
            }
          }
        }
      };

      pipeline.push({
        $facet: {
          total: [{
            $count: 'count'
          }],
          variables: [{
            $unwind: '$pairs'
          }, {
            $project: {
              k: '$pairs.k',
              v: '$pairs.v'
            }
          }, {
            $project: {
              k: 1,
              number: {
                $cond: [{
                  $in: ['$k', numberVariables]
                }, {
                  $convert: {
                    input: '$v',
                    to: 'double',
                    onError: null,
                    onNull: null
                  }
                }, null]
              },
              category: {
                $cond: [{
                  $in: ['$k', categoryFields]
                }, '$v', null]
              },
              day: {
                $cond: [{
                  $in: ['$k', dateVariables]
                }, {
                  $cond: [{
                    $eq: [{
                      $type: '$v'
                    }, 'date']
                  }, {
                    $dateToString: {
                      date: '$v',
                      format: '%Y-%m-%d'
                    }
                  }, {
                    $substrCP: [{
                      $toString: '$v'
                    }, 0, 10]
                  }]
                }, null]
              }
            }
          }, {
            $group: {
              _id: '$k',
              answered: {
                $sum: 1
              },
              numbers: {
                $addToSet: '$number'
              },
              categories: {
                $addToSet: '$category'
              },
              min: {
                $min: '$number'
              },
              max: {
                $max: '$number'
              },
              notIntegers: {
                $sum: {
                  $cond: [{
                    $and: [{
                      $ne: ['$number', null]
                    }, {
                      $ne: ['$number', {
                        $trunc: '$number'
                      }]
                    }]
                  }, 1, 0]
                }
              },
              firstDay: {
                $min: '$day'
              },
              lastDay: {
                $max: '$day'
              }
            }
          }, {
            $project: {
              answered: 1,
              min: 1,
              max: 1,
              notIntegers: 1,
              firstDay: 1,
              lastDay: 1,
              // nulls (answers of other kinds of variable / not numbers) aren't values
              distinctNumbers: {
                $size: {
                  $setDifference: ['$numbers', [null]]
                }
              },
              distinctCategories: {
                $size: {
                  $setDifference: ['$categories', [null]]
                }
              }
            }
          }]
        }
      });

      return getCollection(sourceKey)
        .aggregate(pipeline, {
          allowDiskUse: true
        })
        .toArray();
    })
    .then((result) => {
      const facet = result[0] || {};
      const found = {};
      (facet.variables || []).forEach((item) => {
        found[item._id] = item;
      });
      const info = {
        total: _.get(facet, 'total[0].count', 0),
        variables: {}
      };
      variables.forEach((variable) => {
        const data = found[variable.variable] || {};
        const item = {
          answered: data.answered || 0
        };
        if (numberVariables.indexOf(variable.variable) > -1) {
          item.distinct = data.distinctNumbers || 0;
          item.integers = !data.notIntegers;
          if (typeof data.min === 'number' && typeof data.max === 'number') {
            item.range = data.max - data.min;
          }
        } else if (categoryFields.indexOf(variable.variable) > -1) {
          item.distinct = data.distinctCategories || 0;
        } else if (dateVariables.indexOf(variable.variable) > -1 && data.firstDay && data.lastDay) {
          const span = (new Date(data.lastDay) - new Date(data.firstDay)) / 86400000;
          item.daysSpan = isNaN(span) ? 0 : Math.round(span);
        }
        info.variables[variable.variable] = item;
      });
      return info;
    });
};

/**
 * Number of records of a source that the user can see
 */
const countSourceRecords = (outbreak, sourceKey, options) => {
  const fakeVariable = {
    field: {
      path: '_id'
    }
  };
  return getValuesPipeline(outbreak, sourceKey, fakeVariable, {}, options)
    .then((pipeline) => {
      pipeline[pipeline.length - 1] = {
        $count: 'count'
      };
      return getCollection(sourceKey)
        .aggregate(pipeline, {
          allowDiskUse: true
        })
        .toArray();
    })
    .then((result) => _.get(result, '[0].count', 0));
};

/**
 * Sources of the outbreak & their variables, with how many records answered each one & how to show it
 */
const getVariables = (outbreak, options, withCounts = true) => {
  const sources = SOURCES_ORDER
    .map((sourceKey) => ({
      key: sourceKey,
      definition: SOURCES[sourceKey],
      variables: getSourceVariables(outbreak, sourceKey)
    }))
    .filter((source) => source.variables.length > 0);

  return Promise.all(sources.map((source) => {
    const allowed = userHasPermission(options, source.definition.permission);
    if (!allowed) {
      return {
        key: source.key,
        label: source.definition.label,
        description: source.definition.description,
        records: source.definition.records,
        allowed: false,
        total: 0,
        variables: []
      };
    }

    // without counts: only the number of records (fast), the answers aren't read
    const infoPromise = withCounts ?
      getSourceInfo(outbreak, source.key, source.variables, options) :
      countSourceRecords(outbreak, source.key, options).then((total) => ({
        total,
        variables: {}
      }));
    return infoPromise
      .then((info) => Promise.all(source.variables.map((variable) => getVariableOptions(variable)
        .then((answers) => {
          const variableInfo = info.variables[variable.variable] || {
            answered: 0
          };
          const item = {
            variable: variable.variable,
            text: variable.text,
            answerType: variable.answerType,
            kind: variable.field ? variable.field.kind : undefined,
            parent: variable.parent,
            inactive: variable.inactive || undefined,
            answers,
            scales: getAllowedScales(variable),
            answered: variableInfo.answered,
            distinct: variableInfo.distinct,
            suggestion: suggest(Object.assign({}, variable, {
              answers
            }), variableInfo, info.total)
          };
          return item;
        })))
        .then((variables) => ({
          key: source.key,
          label: source.definition.label,
          description: source.definition.description,
          records: source.definition.records,
          allowed: true,
          total: info.total,
          variables
        })));
  }))
    .then((result) => ({
      scaleCharts: SCALE_CHARTS,
      scaleCards: SCALE_CARDS,
      scaleCardMetrics: SCALE_CARD_METRICS,
      dateGroups: DATE_GROUPS,
      crossScales: CROSS_SCALES,
      crossModes: CROSS_MODES,
      sources: result
    }));
};

/**
 * Check & clean the options of a card
 * Throws when the card can't show the variable
 */
const sanitizeCard = (chart) => {
  const card = _.isPlainObject(chart.card) ? chart.card : {};
  const presets = SCALE_CARDS[chart.scale] || [];
  if (presets.indexOf(card.preset) < 0) {
    throw error('OUTBREAK_DASHBOARD_INVALID_CARD', {
      variable: chart.variable,
      card: card.preset,
      allowed: presets.join(', ')
    });
  }

  const result = {
    preset: card.preset
  };

  // what is measured (custom cards)
  if (card.preset === 'custom') {
    const metrics = SCALE_CARD_METRICS[chart.scale] || [];
    if (metrics.indexOf(card.metric) < 0) {
      throw error('OUTBREAK_DASHBOARD_INVALID_CARD', {
        variable: chart.variable,
        card: `${card.preset} / ${card.metric}`,
        allowed: metrics.join(', ')
      });
    }
    result.metric = card.metric;
  }

  // chosen answers (summed); none: the most frequent answer
  if (Array.isArray(card.values)) {
    const values = _.uniq(card.values
      .filter((value) => typeof value === 'string' || typeof value === 'number')
      .map((value) => String(value)))
      .slice(0, MAX_CARD_VALUES);
    if (values.length) {
      result.values = values;
    }
  }

  // number, percent or both
  if (CARD_DISPLAYS.indexOf(card.display) > -1) {
    result.display = card.display;
  }

  // how many answers are listed (ranking / compare)
  const top = Number(card.top);
  if (Number.isInteger(top) && top >= 2 && top <= 10) {
    result.top = top;
  }

  // sentence under the number
  if (typeof card.label === 'string' && card.label.trim()) {
    result.label = card.label.trim().substring(0, MAX_CARD_LABEL_LENGTH);
  }

  // look
  if (typeof card.icon === 'string' && /^[a-z0-9_]{1,40}$/.test(card.icon)) {
    result.icon = card.icon;
  }
  if (CARD_COLORS.indexOf(card.color) > -1) {
    result.color = card.color;
  }

  // alert colors (percent): warning from / danger from; lowerIsWorse: the alert is for low values
  if (_.isPlainObject(card.thresholds)) {
    const warning = Number(card.thresholds.warning);
    const danger = Number(card.thresholds.danger);
    const thresholds = {};
    if (card.thresholds.warning !== null && card.thresholds.warning !== '' && isFinite(warning)) {
      thresholds.warning = warning;
    }
    if (card.thresholds.danger !== null && card.thresholds.danger !== '' && isFinite(danger)) {
      thresholds.danger = danger;
    }
    if (thresholds.warning !== undefined || thresholds.danger !== undefined) {
      if (card.thresholds.lowerIsWorse === true) {
        thresholds.lowerIsWorse = true;
      }
      result.thresholds = thresholds;
    }
  }

  return result;
};

/**
 * Check & clean the ranges of the numbers
 */
const sanitizeBins = (bins, variableName) => {
  bins = _.isPlainObject(bins) ? bins : {};
  if (bins.mode === 'custom') {
    const edges = (Array.isArray(bins.edges) ? bins.edges : [])
      .map((edge) => Number(edge))
      .filter((edge) => isFinite(edge));
    const sortedEdges = _.sortedUniq(edges.slice().sort((a, b) => a - b));
    if (!sortedEdges.length || sortedEdges.length > MAX_BIN_EDGES) {
      throw error('OUTBREAK_DASHBOARD_INVALID_BINS', {
        variable: variableName,
        max: MAX_BIN_EDGES
      });
    }
    return {
      mode: 'custom',
      edges: sortedEdges
    };
  }
  const count = Number(bins.count);
  const result = {
    mode: 'auto'
  };
  if (Number.isInteger(count) && count >= 2 && count <= 30) {
    result.count = count;
  }
  return result;
};

/**
 * Check & clean the 2nd variable of a chart (crossing): of a source with the same records & of a kind that can be crossed
 * Throws when it is invalid
 */
const sanitizeCross = (outbreak, chart) => {
  const cross = chart.cross;
  const crossSource = SOURCES[cross.source];
  if (!crossSource || crossSource.records !== SOURCES[chart.source].records) {
    throw error('OUTBREAK_DASHBOARD_INVALID_SOURCE', {
      source: cross.source
    });
  }
  const variable = findVariable(outbreak, cross.source, cross.variable);
  if (!variable) {
    throw error('OUTBREAK_DASHBOARD_VARIABLE_NOT_FOUND', {
      source: cross.source,
      variable: cross.variable
    });
  }
  const scales = getAllowedScales(variable).filter((scale) => CROSS_SCALES.indexOf(scale) > -1);
  const crossed = cross.source === chart.source && cross.variable === chart.variable;
  if (
    crossed ||
    scales.indexOf(cross.scale) < 0 ||
    CROSS_SCALES.indexOf(chart.scale) < 0 ||
    (chart.scale === 'date' && cross.scale === 'date')
  ) {
    throw error('OUTBREAK_DASHBOARD_INVALID_SCALE', {
      variable: cross.variable,
      scale: cross.scale,
      allowed: scales.join(', ')
    });
  }

  const result = {
    source: cross.source,
    variable: cross.variable,
    scale: cross.scale
  };
  if (cross.scale === 'continuous') {
    result.bins = sanitizeBins(cross.bins, cross.variable);
  }
  if (cross.scale === 'date') {
    result.dateGroup = DATE_GROUPS.indexOf(cross.dateGroup) > -1 ? cross.dateGroup : 'week';
  }
  return result;
};

/**
 * Check & clean the charts of a dashboard that is saved
 * Throws when a chart is invalid
 */
const sanitizeCharts = (outbreak, charts) => {
  if (!Array.isArray(charts)) {
    throw error('OUTBREAK_DASHBOARD_INVALID_CHARTS', {
      reason: 'charts must be a list'
    });
  }
  if (charts.length > MAX_CHARTS) {
    throw error('OUTBREAK_DASHBOARD_INVALID_CHARTS', {
      reason: `at most ${MAX_CHARTS} charts`
    });
  }

  const ids = {};
  return charts.map((chart, index) => {
    if (!_.isPlainObject(chart)) {
      throw error('OUTBREAK_DASHBOARD_INVALID_CHARTS', {
        reason: `chart ${index + 1} is not an object`
      });
    }

    // source & variable
    const source = SOURCES[chart.source];
    if (!source) {
      throw error('OUTBREAK_DASHBOARD_INVALID_SOURCE', {
        source: chart.source
      });
    }
    const variable = findVariable(outbreak, chart.source, chart.variable);
    if (!variable) {
      throw error('OUTBREAK_DASHBOARD_VARIABLE_NOT_FOUND', {
        source: chart.source,
        variable: chart.variable
      });
    }

    // kind of variable & chart
    const scales = getAllowedScales(variable);
    if (scales.indexOf(chart.scale) < 0) {
      throw error('OUTBREAK_DASHBOARD_INVALID_SCALE', {
        variable: chart.variable,
        scale: chart.scale,
        allowed: scales.join(', ')
      });
    }
    const isCard = chart.chart === CARD_CHART;

    // crossing with a 2nd variable (charts only)
    const cross = !isCard && _.isPlainObject(chart.cross) ? sanitizeCross(outbreak, chart) : null;
    const charts = cross ? getCrossCharts(chart.scale, cross.scale) : SCALE_CHARTS[chart.scale];
    const chartType = isCard ? CARD_CHART : (charts.indexOf(chart.chart) > -1 ? chart.chart : charts[0]);
    if (chart.scale === 'nominal' && chartType === 'pie' && variable.answerType === ANSWER_TYPE.MULTIPLE) {
      throw error('OUTBREAK_DASHBOARD_INVALID_CHART', {
        variable: chart.variable,
        chart: chartType
      });
    }

    // id
    let id = typeof chart.id === 'string' && /^[\w-]{1,40}$/.test(chart.id) ? chart.id : `chart-${index + 1}`;
    while (ids[id]) {
      id = `${id}-${index + 1}`;
    }
    ids[id] = true;

    const result = {
      id,
      source: chart.source,
      variable: chart.variable,
      scale: chart.scale,
      chart: chartType,
      size: CHART_SIZES.indexOf(chart.size) > -1 ? chart.size : 'third'
    };

    // card: its size & what it shows
    if (isCard) {
      result.size = CARD_SIZES.indexOf(chart.size) > -1 ? chart.size : 'small';
      result.card = sanitizeCard(chart);
    }

    // custom title
    if (typeof chart.title === 'string' && chart.title.trim()) {
      result.title = chart.title.trim().substring(0, MAX_TITLE_LENGTH);
    }

    // order of the categories (ordinal)
    if (chart.scale === 'ordinal' && Array.isArray(chart.order)) {
      result.order = _.uniq(chart.order.filter((value) => typeof value === 'string')).slice(0, MAX_ORDER_VALUES);
    }

    // ranges of the numbers
    if (chart.scale === 'continuous') {
      result.bins = sanitizeBins(chart.bins, chart.variable);
    }

    // grouping of the dates
    if (chart.scale === 'date') {
      result.dateGroup = DATE_GROUPS.indexOf(chart.dateGroup) > -1 ? chart.dateGroup : 'week';
    }

    // direction of the bars (none: automatic, horizontal when there are many categories or long labels)
    if (chartType === 'bar' && BAR_ORIENTATIONS.indexOf(chart.orientation) > -1) {
      result.orientation = chart.orientation;
    }

    // crossing & how the 2nd variable is shown
    if (cross) {
      result.cross = cross;
      result.crossMode = CROSS_MODES.indexOf(chart.crossMode) > -1 ? chart.crossMode : CROSS_MODES[0];
    }

    return result;
  });
};

module.exports = {
  SOURCES,
  SCALE_CHARTS,
  SCALE_CARDS,
  getVariables,
  getStatistics,
  sanitizeCharts,
  // exported for tests
  getChartableQuestions,
  getAllowedScales,
  prefixQueryFields
};
